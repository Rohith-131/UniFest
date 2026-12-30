import { EventEmitter } from 'node:events';

export interface DomainEvents {
  'user.status_changed': { userId: string; actorId: string; newStatus: string };
  'user.gate_permission_changed': { userId: string; actorId: string; enabled: boolean };
}

class TypedEventBus {
  private emitter = new EventEmitter();

  emit<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]): void {
    this.emitter.emit(event, payload);
  }

  on<K extends keyof DomainEvents>(event: K, listener: (payload: DomainEvents[K]) => void): void {
    this.emitter.on(event, listener);
  }
}

export const domainEvents = new TypedEventBus();
