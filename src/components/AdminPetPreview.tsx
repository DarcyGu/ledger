import React, { useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { createInitialSharedPetState, type PetCatalogItem } from '../../edge-functions/_lib/petConfig';
import type { RuntimeConfig } from '../../edge-functions/_lib/runtimeConfig';
import { AppNavigation } from './AppNavigation';
import { PetPage } from './PetPage';

export const devices = [
  { w: 390, h: 844, top: 47, bottom: 34, side: 0 },
  { w: 393, h: 852, top: 59, bottom: 34, side: 0 },
  { w: 430, h: 932, top: 59, bottom: 34, side: 0 },
  { w: 375, h: 667, top: 20, bottom: 0, side: 0 },
  { w: 844, h: 390, top: 0, bottom: 21, side: 47 },
  { w: 844, h: 480, top: 0, bottom: 21, side: 0 },
];

interface PreviewProps {
  device: typeof devices[number];
  config: RuntimeConfig['pet'];
  items: PetCatalogItem[];
  selected: PetCatalogItem;
  shop: boolean;
}

const noAction = async (): Promise<never> => { throw new Error('只读预览'); };

// A scaled div alone still resolves vw, dvh and media queries against the admin's
// desktop. A real viewport lets the production layout handle the entire scene.
export function AdminPetPreview({ device, config, items, shop, selected }: PreviewProps) {
  const [doc, setDoc] = useState<Document>();
  const pet = useMemo(() => ({
    ...createInitialSharedPetState({ name: '麻薯', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 60 }),
    coins: 8000, budgetsByUser: { a: 60, b: 60 },
  }), []);
  useLayoutEffect(() => {
    if (!doc) return;
    const root = doc.documentElement.style;
    root.setProperty('--safe-area-bottom', device.bottom + 'px');
    for (const [side, inset] of Object.entries({ top: device.top, bottom: device.bottom, left: device.side, right: device.side })) {
      root.setProperty('--pet-inset-' + side, inset + 'px');
    }
  }, [device, doc]);

  return <>
    <iframe title="宠物页面预览" tabIndex={-1}
      style={{ width: device.w, height: device.h, pointerEvents: 'none', border: 0, display: 'block' }}
      srcDoc="<!doctype html><html lang='zh-CN'><head></head><body id='root'></body></html>"
      onLoad={event => {
        const frame = event.currentTarget.contentDocument;
        if (!frame || frame === doc) return;
        document.querySelectorAll('style,link[rel="stylesheet"]').forEach(node => frame.head.append(node.cloneNode(true)));
        setDoc(frame);
      }} />
    {doc && createPortal(
      <>
        <PetPage studio={{ config, items, shop, selected }} myUserId="a" partner={{ id: 'b', username: '小满' }}
          pet={pet} isLoading={false} expenses={[]} todayKey="2026-01-02" audToCnyRate={5}
          onBack={noAction} onAdopt={noAction} onFeed={noAction} onTask={noAction} onClaimYesterday={noAction}
          onUpdatePet={noAction} onSetPartnerBudget={noAction} onGoToDate={noAction} />
        {!shop && <AppNavigation activePage="pet" paired ledgerPending={false} hasPetReward={false}
          unreadChatCount={0} onSelectPage={noAction} />}
      </>,
      doc.body,
    )}
  </>;
}
