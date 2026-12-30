import { EventEmitter } from 'node:events';

export interface DomainEvents {
  'user.status_changed': { userId: string; actorId: string; newStatus: string };
  'user.gate_permission_changed': { userId: string; actorId: string; enabled: boolean };
  'booking.requested': { bookingId: string; venueId: string; clubId: string };
  'booking.approved': { bookingId: string; venueId: string; actorId: string };
  'booking.rejected': { bookingId: string; venueId: string; actorId: string };
  'booking.cancelled': { bookingId: string; venueId: string; actorId: string };
  'wallet.topup_confirmed': { intentId: string; userId: string; transactionId: string; amount: number };
  'payment_request.created': { paymentRequestId: string; vendorId: string; amount: number };
  'payment_request.paid': { paymentRequestId: string; transactionId: string; vendorId: string; payerId: string; amount: number };
  'payment_request.cancelled': { paymentRequestId: string; vendorId: string };
  'receipt.collected': { paymentRequestId: string; transactionId: string; vendorId: string };
  'payment.reversed': { reversalTransactionId: string; reversesTransactionId: string; amount: number; actorId: string };
  'invitation.created': { invitationId: string; guestId: string; clubId: string | null };
  'invitation.responded': { invitationId: string; decision: 'accept' | 'decline'; passId?: string };
  'invitation.revoked': { invitationId: string; actorId: string };
  'checkin.admitted': { checkinId: string; passId: string; festDay: string; gate: string };
}

export interface EventPublisher {
  emit<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]): void;
}

class TypedEventBus implements EventPublisher {
  private emitter = new EventEmitter();

  emit<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]): void {
    this.emitter.emit(event, payload);
  }

  on<K extends keyof DomainEvents>(event: K, listener: (payload: DomainEvents[K]) => void): void {
    this.emitter.on(event, listener);
  }
}

export const domainEvents = new TypedEventBus();
