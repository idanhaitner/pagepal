export interface Notifier {
  send(channel: 'email' | 'slack', tenantId: string, payload: Record<string, unknown>): Promise<void>;
}
