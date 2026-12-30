export const ROLES = ['student', 'club', 'vendor', 'admin'] as const;
export type RoleName = (typeof ROLES)[number];

export const REGISTERABLE_ROLES = ['student', 'club', 'vendor'] as const;
export type RegisterableRole = (typeof REGISTERABLE_ROLES)[number];

export const USER_STATUSES = ['active', 'pending', 'rejected', 'frozen'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const PERMISSIONS = {
  EVENT_REGISTER: 'event:register',
  WALLET_USE: 'wallet:use',
  WALLET_READ: 'wallet:read',
  PAYMENT_AUTHORISE: 'payment:authorise',
  BOOKING_REQUEST: 'booking:request',
  BOOKING_CANCEL: 'booking:cancel',
  EVENT_MANAGE: 'event:manage',
  GUEST_INVITE: 'guest:invite',
  PAYMENT_REQUEST: 'payment:request',
  PAYMENT_REVERSE: 'payment:reverse',
  RECEIPT_VERIFY: 'receipt:verify',
  VENUE_MANAGE: 'venue:manage',
  BOOKING_APPROVE: 'booking:approve',
  CHECKIN_SCAN: 'checkin:scan',
  USER_MANAGE: 'user:manage',
  DASHBOARD_VIEW: 'dashboard:view',
  AUDIT_VIEW: 'audit:view',
  PROOFLAB_RUN: 'prooflab:run',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly PermissionCode[] = Object.values(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<RoleName, readonly PermissionCode[]> = {
  student: [
    PERMISSIONS.EVENT_REGISTER,
    PERMISSIONS.WALLET_USE,
    PERMISSIONS.WALLET_READ,
    PERMISSIONS.PAYMENT_AUTHORISE,
  ],
  club: [
    PERMISSIONS.BOOKING_REQUEST,
    PERMISSIONS.BOOKING_CANCEL,
    PERMISSIONS.EVENT_MANAGE,
    PERMISSIONS.GUEST_INVITE,
  ],
  vendor: [
    PERMISSIONS.WALLET_READ,
    PERMISSIONS.PAYMENT_REQUEST,
    PERMISSIONS.PAYMENT_REVERSE,
    PERMISSIONS.RECEIPT_VERIFY,
  ],
  admin: [
    PERMISSIONS.VENUE_MANAGE,
    PERMISSIONS.BOOKING_APPROVE,
    PERMISSIONS.BOOKING_CANCEL,
    PERMISSIONS.GUEST_INVITE,
    PERMISSIONS.PAYMENT_REVERSE,
    PERMISSIONS.CHECKIN_SCAN,
    PERMISSIONS.USER_MANAGE,
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.PROOFLAB_RUN,
  ],
};

export const ROLE_HOME_PATH: Record<RoleName, string> = {
  student: '/student',
  club: '/club',
  vendor: '/vendor',
  admin: '/admin',
};
