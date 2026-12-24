// One-time, standalone migration. Never imported by Pages or the app server.
import { pathToFileURL } from 'node:url';
import { getStore, type Store } from '@edgeone/pages-blob';
import dotenv from 'dotenv';
import { assetKey, blobPath, parseMedia, readBlob, validMediaId, type MediaStore, type StoredAsset } from '../edge-functions/_lib/chatMedia.ts';
import { getUpstashConfig, redisCmd } from '../edge-functions/_lib/upstashLedger.ts';

type Source = MediaStore & Pick<Store, 'list'>;
type Destination = MediaStore & Pick<Store, 'set'>;

export async function migrateChatMedia(
  source: Source, destination: Destination,
  lookup: (owner: string, id: string) => Promise<StoredAsset | null>,
  apply = false,
) {
  const totals = { pending: 0, copied: 0, existing: 0, untracked: 0, failed: 0 };
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await source.list({ consistency: 'strong', paginate: false, cursor });
    for (const { key } of page.blobs) {
      const original = key.replace(/-thumb$/, '');
      if (seen.has(original)) continue;
      seen.add(original);
      const [owner, id] = original.split('/');
      if (!/^[\w-]{1,64}$/.test(owner) || !validMediaId(id) || blobPath(owner, id) !== original) {
        totals.untracked++;
        continue;
      }
      const asset = await lookup(owner, id);
      if (!asset) { totals.untracked++; continue; }
      const media = parseMedia(asset.media);
      if (!media || media.id !== id || asset.owner !== owner) { totals.failed++; continue; }
      for (const thumb of media.thumbnail ? [false, true] : [false]) {
        const digest = thumb ? asset.thumbDigest : asset.digest;
        if (!digest || !/^[a-f0-9]{64}$/.test(digest)) { totals.failed++; continue; }
        try {
          const { bytes } = await readBlob(source, owner, media, thumb, digest);
          try {
            await readBlob(destination, owner, media, thumb, digest);
            totals.existing++;
            continue;
          } catch (error) {
            // Never treat an unreadable, changed or oversized file as an empty slot.
            if (!(error instanceof Error && error.message === 'media_missing')) throw error;
          }
          if (!apply) { totals.pending++; continue; }
          await destination.set(blobPath(owner, id, thumb), bytes.buffer);
          await readBlob(destination, owner, media, thumb, digest);
          totals.copied++;
        } catch {
          totals.failed++;
        }
      }
    }
    cursor = page.cursor;
  } while (cursor);
  return totals;
}

async function main() {
  dotenv.config({ path: ['.env.media', '.env'], quiet: true });
  const cfg = getUpstashConfig();
  const { MEDIA_TEST_PROJECT_ID: from, MEDIA_TEST_TOKEN: sourceToken,
    MEDIA_PROD_PROJECT_ID: to, MEDIA_PROD_TOKEN: targetToken } = process.env;
  if (!cfg || !from || !to || from === to || !sourceToken || !targetToken) {
    console.error('请在本地配置共享 Redis 及两个不同项目的临时凭据，详见 MEDIA.md。');
    process.exitCode = 1;
    return;
  }
  const apply = process.argv.length === 3 && process.argv[2] === '--apply';
  const totals = await migrateChatMedia(
    getStore({ name: 'chat-media', projectId: from, token: sourceToken }),
    getStore({ name: 'chat-media', projectId: to, token: targetToken }),
    async (owner, id) => {
      const raw = await redisCmd<string | null>(cfg, 'HGET', assetKey(owner), id);
      return raw ? JSON.parse(raw) : null;
    }, apply,
  );
  console.log(apply ? '已执行复制' : '仅检查，未写入', totals);
  if (totals.failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('迁移中断，请检查项目、权限和网络后重新检查。');
    process.exitCode = 1;
  });
}
