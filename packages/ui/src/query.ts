'use client';

import { QueryClient, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, ApiError, platformApi, session } from './api';

/** One QueryClient per browser tab: cached for 30 s, one retry for network errors, none for API refusals. */
export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, err) => !(err instanceof ApiError) && count < 1,
      },
    },
  });
}

/** Cache key for a tenant API path: includes the organization and workspace, so switching never shows stale data. */
export const apiKey = (path: string): QueryKey => {
  const s = session.get();
  return ['api', s?.tenant ?? '', s?.workspaceId ?? '', path];
};

/**
 * Reads a tenant API path (GET). Pass null to wait (e.g. until an id is known).
 * `deps`: extra values that should refetch when they change (e.g. the shell's `version` after a workspace switch).
 */
export function useApi<T>(path: string | null, opts: { enabled?: boolean; deps?: unknown[] } = {}) {
  return useQuery<T, ApiError>({
    queryKey: [...apiKey(path ?? ''), ...(opts.deps ?? [])],
    queryFn: () => api<T>(path!),
    enabled: path !== null && (opts.enabled ?? true),
  });
}

/** Changes data (POST / PUT / PATCH / DELETE) and refreshes the listed paths afterwards. */
export function useApiMutation<TBody = unknown, TResult = unknown>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string | ((body: TBody) => string),
  opts: { invalidate?: string[] } = {},
) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({
    mutationFn: (body: TBody) => api<TResult>(typeof path === 'function' ? path(body) : path, { method, body: method === 'DELETE' ? undefined : body }),
    onSuccess: () => Promise.all((opts.invalidate ?? []).map((p) => qc.invalidateQueries({ queryKey: apiKey(p) }))),
  });
}

export const platformKey = (path: string): QueryKey => ['platform', path];
/** Reads a Platform Console path (GET), shared between everything on the page that needs it. */
export function usePlatform<T>(path: string | null) {
  return useQuery<T, ApiError>({ queryKey: platformKey(path ?? ''), queryFn: () => platformApi<T>(path!), enabled: path !== null });
}

export { useQueryClient };
