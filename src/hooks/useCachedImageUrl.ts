import { useEffect, useState, type RefObject } from 'react';
import {
  getMemoryCachedImageUrl,
  loadCachedImageUrl,
  readPersistentImageCacheUrl,
  releaseImageUrl,
  retainImageUrl,
  type ImageCacheKind,
} from '../utils/chatImageCache';

export interface UseCachedImageUrlOptions {
  attempt?: number;
  lazyRef?: RefObject<Element | null>;
  cache?: ImageCacheKind;
}

export interface UseCachedImageUrlResult {
  src: string | null;
  loading: boolean;
  failed: boolean;
}

export function useCachedImageUrl(
  url: string | null | undefined,
  options?: UseCachedImageUrlOptions,
): UseCachedImageUrlResult {
  const attempt = options?.attempt ?? 0;
  const lazyRef = options?.lazyRef;
  const cache = options?.cache ?? 'chat';
  const bypass = attempt > 0;

  const [state, setState] = useState<{
    key: string;
    src: string | null;
    loading: boolean;
    failed: boolean;
  }>(() => {
    const key = url ? `${cache}:${url}#${attempt}` : '';
    const hit = url && !bypass ? getMemoryCachedImageUrl(url, cache) : null;
    return {
      key,
      src: hit,
      loading: Boolean(url && !hit),
      failed: false,
    };
  });

  useEffect(() => {
    if (cache === 'pet' && url?.startsWith('https://')) {
      // Render directly, including hosts without fetch/CORS support.
      setState({ key: cache + ':' + url + '#' + attempt, src: url, loading: false, failed: false });
      return;
    }
    if (!url) {
      setState({ key: '', src: null, loading: false, failed: false });
      return;
    }
    const key = `${cache}:${url}#${attempt}`;
    let cancelled = false;
    let retainedUrl: string | null = null;
    let observer: IntersectionObserver | null = null;
    let startedFetch = false;

    const applyUrl = (nextUrl: string) => {
      if (cancelled) return;
      if (retainedUrl && retainedUrl !== nextUrl) {
        releaseImageUrl(retainedUrl);
      }
      retainImageUrl(nextUrl);
      retainedUrl = nextUrl;
      setState({ key, src: nextUrl, loading: false, failed: false });
    };

    const startNetworkOrCache = () => {
      if (startedFetch || cancelled) return;
      startedFetch = true;
      void loadCachedImageUrl(url, { bypassCache: bypass, cache })
        .then(applyUrl)
        .catch(() => {
          if (!cancelled) {
            setState({ key, src: null, loading: false, failed: true });
          }
        });
    };

    if (!bypass) {
      const memHit = getMemoryCachedImageUrl(url, cache);
      if (memHit) {
        applyUrl(memHit);
        return () => {
          cancelled = true;
          if (retainedUrl) releaseImageUrl(retainedUrl);
        };
      }
    }

    setState({ key, src: null, loading: true, failed: false });

    const el = lazyRef?.current;
    if (el && !bypass && typeof IntersectionObserver !== 'undefined') {
      void readPersistentImageCacheUrl(url, cache).then(cached => {
        if (cancelled || startedFetch) return;
        if (cached) {
          startedFetch = true;
          observer?.disconnect();
          observer = null;
          applyUrl(cached);
        }
      });

      observer = new IntersectionObserver(
        entries => {
          if (entries.some(entry => entry.isIntersecting)) {
            observer?.disconnect();
            observer = null;
            startNetworkOrCache();
          }
        },
        { rootMargin: '600px 0px' },
      );
      observer.observe(el);
    } else {
      startNetworkOrCache();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (retainedUrl) releaseImageUrl(retainedUrl);
    };
  }, [url, attempt, bypass, lazyRef, cache]);

  const expectedKey = url ? `${cache}:${url}#${attempt}` : '';
  if (state.key !== expectedKey) {
    const hit = url && !bypass ? getMemoryCachedImageUrl(url, cache) : null;
    return {
      src: hit,
      loading: Boolean(url && !hit),
      failed: false,
    };
  }
  return { src: state.src, loading: state.loading, failed: state.failed };
}
