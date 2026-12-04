// Data for the screens, kept fresh by polling (the plan's choice over WebSockets).
// Actions refresh the affected data straight away instead of waiting for the next poll.
import type { CreateOrderInput, OrderStatus, SiteStatus } from '@factorymustgrow/shared';
import {
  keepPreviousData,
  skipToken,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from './client';

const POLL_MS = 2000;

const keys = {
  orders: (status?: OrderStatus) => ['orders', { status }] as const,
  order: (id: string) => ['order', id] as const,
  decisions: (orderId: string) => ['decisions', orderId] as const,
  clock: ['clock'] as const,
  destinations: ['destinations'] as const,
  sites: ['sites'] as const,
  machines: ['machines'] as const,
  siteQueue: (siteId: string) => ['site-queue', siteId] as const,
  siteEvents: (siteId: string) => ['site-events', siteId] as const,
  reroutes: ['reroutes'] as const,
  schedule: (from: string, to: string) => ['schedule', { from, to }] as const,
  // Every action on an order's proposal (approve, approve another machine, reject) shares
  // this key, so a screen can tell when any of them is running.
  proposalAction: (orderId: string) => ['proposal-action', orderId] as const,
};

// How many events the site panel's event log shows.
const EVENT_LOG_SIZE = 30;

export function useOrders(status?: OrderStatus) {
  return useQuery({
    queryKey: keys.orders(status),
    queryFn: () => api.listOrders(status),
    refetchInterval: POLL_MS,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: keys.order(id),
    queryFn: () => api.getOrder(id),
    refetchInterval: POLL_MS,
  });
}

export function useDecisions(orderId: string) {
  return useQuery({
    queryKey: keys.decisions(orderId),
    queryFn: () => api.listDecisions(orderId),
    refetchInterval: POLL_MS,
  });
}

export function useClock() {
  return useQuery({ queryKey: keys.clock, queryFn: api.getClock, refetchInterval: POLL_MS });
}

// Destinations only change when the shipping table does, so they aren't polled.
export function useDestinations() {
  return useQuery({
    queryKey: keys.destinations,
    queryFn: api.listDestinations,
    staleTime: 5 * 60 * 1000,
  });
}

// Creating an order changes every orders list, so they all reload afterwards.
export function useCreateOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateOrderInput) => api.createOrder(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['orders'] }),
  });
}

// The reroutes waiting for an operator. Polled on every page, for the count in the header.
export function useReroutes() {
  return useQuery({ queryKey: keys.reroutes, queryFn: api.listReroutes, refetchInterval: POLL_MS });
}

// Every machine's jobs in the window [from, to), as ISO timestamps; nothing is fetched until
// the window is known. While another window loads, the previous one stays on screen instead
// of an empty timeline.
export function useSchedule(view: { from: string; to: string } | null) {
  return useQuery({
    queryKey: keys.schedule(view?.from ?? '', view?.to ?? ''),
    queryFn: view ? () => api.getSchedule(view.from, view.to) : skipToken,
    refetchInterval: POLL_MS,
    placeholderData: keepPreviousData,
  });
}

// After any action on an order, everything showing it reloads: its proposal may have left the
// reroute list, and its booking may have moved to another machine's queue.
function useRefreshOrder(orderId: string) {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
      queryClient.invalidateQueries({ queryKey: keys.order(orderId) }),
      queryClient.invalidateQueries({ queryKey: keys.decisions(orderId) }),
      queryClient.invalidateQueries({ queryKey: keys.reroutes }),
      queryClient.invalidateQueries({ queryKey: ['site-queue'] }),
      queryClient.invalidateQueries({ queryKey: ['schedule'] }),
    ]);
}

// Whether any action on this order's proposal is running, from any component.
export function useIsProposalActionRunning(orderId: string): boolean {
  return useIsMutating({ mutationKey: keys.proposalAction(orderId) }) > 0;
}

export function useRouteOrder(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({ mutationFn: () => api.routeOrder(orderId), onSettled: refresh });
}

export function useApproveDecision(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({
    mutationKey: keys.proposalAction(orderId),
    mutationFn: (decisionId: string) => api.approveDecision(decisionId),
    onSettled: refresh,
  });
}

// Approves another viable candidate of the proposal instead of the proposed machine.
export function useApproveAlternative(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({
    mutationKey: keys.proposalAction(orderId),
    mutationFn: ({ decisionId, machineId }: { decisionId: string; machineId: string }) =>
      api.approveAlternative(decisionId, machineId),
    onSettled: refresh,
  });
}

export function useRejectDecision(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({
    mutationKey: keys.proposalAction(orderId),
    mutationFn: ({ decisionId, reason }: { decisionId: string; reason: string }) =>
      api.rejectDecision(decisionId, reason),
    onSettled: refresh,
  });
}

export function useSites() {
  return useQuery({ queryKey: keys.sites, queryFn: api.listSites, refetchInterval: POLL_MS });
}

export function useMachines() {
  return useQuery({ queryKey: keys.machines, queryFn: api.listMachines, refetchInterval: POLL_MS });
}

export function useSiteQueue(siteId: string) {
  return useQuery({
    queryKey: keys.siteQueue(siteId),
    queryFn: () => api.getSiteQueue(siteId),
    refetchInterval: POLL_MS,
  });
}

export function useSiteEvents(siteId: string) {
  return useQuery({
    queryKey: keys.siteEvents(siteId),
    queryFn: () => api.listSiteEvents(siteId, EVENT_LOG_SIZE),
    refetchInterval: POLL_MS,
  });
}

// After any action on a site or its machines, everything showing them reloads. A failure
// also frees jobs and blocks orders, so the orders and reroutes reload too.
function useRefreshSite(siteId: string) {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.sites }),
      queryClient.invalidateQueries({ queryKey: keys.machines }),
      queryClient.invalidateQueries({ queryKey: keys.siteQueue(siteId) }),
      queryClient.invalidateQueries({ queryKey: keys.siteEvents(siteId) }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
      queryClient.invalidateQueries({ queryKey: keys.reroutes }),
      queryClient.invalidateQueries({ queryKey: ['schedule'] }),
    ]);
}

export function useSetSiteStatus(siteId: string) {
  const refresh = useRefreshSite(siteId);

  return useMutation({
    mutationFn: (status: SiteStatus) => api.setSiteStatus(siteId, status),
    onSettled: refresh,
  });
}

export function useFailMachine(siteId: string) {
  const refresh = useRefreshSite(siteId);

  return useMutation({
    mutationFn: (machineId: string) => api.failMachine(machineId),
    onSettled: refresh,
  });
}

export function useResetMachine(siteId: string) {
  const refresh = useRefreshSite(siteId);

  return useMutation({
    mutationFn: (machineId: string) => api.resetMachine(machineId),
    onSettled: refresh,
  });
}
