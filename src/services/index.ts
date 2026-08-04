/**
 * Service selection. the mock is the default so the app runs with `npm run dev` and
 * nothing else; Phase 6 swaps in the HTTP implementation behind VITE_USE_REAL_BACKEND.
 */
import type { WorkbenchService } from './WorkbenchService';
import { MockWorkbenchService } from './MockWorkbenchService';
import { HttpWorkbenchService } from './HttpWorkbenchService';

let instance: WorkbenchService | null = null;

export function useRealBackend(): boolean {
  return import.meta.env?.VITE_USE_REAL_BACKEND === 'true';
}

export function getService(): WorkbenchService {
  if (!instance) {
    instance = useRealBackend()
      ? new HttpWorkbenchService(import.meta.env?.VITE_BACKEND_URL ?? 'http://localhost:8000')
      : new MockWorkbenchService();
  }
  return instance;
}

/** Test seam. */
export function __setService(service: WorkbenchService | null): void {
  instance = service;
}

export type { WorkbenchService };
