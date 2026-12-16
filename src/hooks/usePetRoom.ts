import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fetchPetStateApi, type PetContext } from '../api/client';
import type { PetStateResponse, SharedPetState } from '../types/pet';

type Room = { key: string; pet: SharedPetState | null };
const roomKey = (uid?: string, pid?: string) => uid && pid ? uid + ':' + pid : '';

export function usePetRoom(uid?: string, pid?: string, token?: string | null, awaitingSnapshot = false) {
  const key = roomKey(uid, pid);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [room, setRoom] = useState<Room | null>(null);
  const [failedKey, setFailedKey] = useState('');
  const writing = useRef(false);
  const active = room?.key === key ? room : null;

  // Bootstrap, realtime and writes can complete out of order. Only display
  // server-confirmed snapshots, and never move a room backwards.
  const accept = useCallback((userId: string, partnerId: string, pet: SharedPetState | null) => {
    const nextKey = roomKey(userId, partnerId);
    setFailedKey('');
    setRoom(prev => {
      if (prev?.key === nextKey && prev.pet &&
          (!pet || (prev.pet.revision ?? 0) > (pet.revision ?? 0))) return prev;
      return { key: nextKey, pet };
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!uid || !pid || currentKey.current !== key) return;
    setFailedKey('');
    try {
      const res = await fetchPetStateApi({ userId: uid, partnerId: pid, token });
      if (currentKey.current === key && res.partner.id === pid) accept(uid, pid, res.pet);
    } catch {
      if (currentKey.current === key) setFailedKey(key);
    }
  }, [uid, pid, token, key, accept]);

  const loaded = !!active;
  useEffect(() => {
    if (!key) setRoom(null);
    else if (!loaded && !awaitingSnapshot) void refresh();
  }, [key, loaded, refresh, awaitingSnapshot]);

  const commit = useCallback(async <T extends PetStateResponse>(send: (ctx: PetContext) => Promise<T>) => {
    if (!uid || !pid || currentKey.current !== key || !active) throw new Error('请先同步小窝');
    if (writing.current) throw new Error('上一条操作仍在确认中');
    writing.current = true;
    try {
      const result = await send({ userId: uid, partnerId: pid, token, revision: active.pet?.revision ?? 0 });
      if (currentKey.current === key && result.partner.id === pid) accept(uid, pid, result.pet);
      return result;
    } catch (error) {
      if (currentKey.current === key && error instanceof ApiError) {
        if (error.data?.pet) accept(uid, pid, error.data.pet);
        else if (!error.status || error.status === 409 || error.status >= 500) void refresh();
      }
      throw error;
    } finally {
      writing.current = false;
    }
  }, [uid, pid, token, key, active, accept, refresh]);

  return {
    petState: active?.pet ?? null, isLoadingPet: !!key && !loaded && failedKey !== key,
    petLoadFailed: !!key && !loaded && failedKey === key, refreshPet: refresh,
    acceptPet: accept, commitPet: commit,
  };
}
