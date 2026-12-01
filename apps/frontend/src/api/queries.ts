// Data for the screens, kept fresh by polling (the plan's choice over WebSockets).
// Actions refresh the affected data straight away instead of waiting for the next poll.
import type { CreateOrderInput, OrderStatus, SiteStatus } from '@factorymustgrow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

// After any action on an order, everything showing it reloads.
function useRefreshOrder(orderId: string) {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
      queryClient.invalidateQueries({ queryKey: keys.order(orderId) }),
      queryClient.invalidateQueries({ queryKey: keys.decisions(orderId) }),
    ]);
}

export function useRouteOrder(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({ mutationFn: () => api.routeOrder(orderId), onSettled: refresh });
}

export function useApproveDecision(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({
    mutationFn: (decisionId: string) => api.approveDecision(decisionId),
    onSettled: refresh,
  });
}

export function useRejectDecision(orderId: string) {
  const refresh = useRefreshOrder(orderId);

  return useMutation({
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
// also frees jobs and blocks orders, so the orders reload too.
function useRefreshSite(siteId: string) {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.sites }),
      queryClient.invalidateQueries({ queryKey: keys.machines }),
      queryClient.invalidateQueries({ queryKey: keys.siteQueue(siteId) }),
      queryClient.invalidateQueries({ queryKey: keys.siteEvents(siteId) }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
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
