import { errors } from '../core/errors.js';

// Five admin roles, each a fixed set of capabilities. The server checks the
// capability, never the screen: hiding a button is presentation, refusing the
// request is the rule. A role that is not listed for a capability cannot use it,
// and a user who is not an admin has no capabilities at all.
export const ADMIN_ROLES = ['super_admin', 'finance_admin', 'support_admin', 'operations_admin', 'read_only'];

export const ROLE_LABELS = {
  super_admin: { en: 'Super Admin', ar: 'أدمن عام' },
  finance_admin: { en: 'Finance Admin', ar: 'أدمن مالي' },
  support_admin: { en: 'Support Admin', ar: 'أدمن دعم' },
  operations_admin: { en: 'Operations Admin', ar: 'أدمن عمليات' },
  read_only: { en: 'Read Only Admin', ar: 'أدمن قراءة فقط' },
};

// Every capability the admin surface uses. `read` capabilities are the panels;
// the rest are the actions inside them.
export const CAPABILITIES = {
  'dashboard.read': ['super_admin', 'finance_admin', 'support_admin', 'operations_admin', 'read_only'],
  'users.read': ['super_admin', 'finance_admin', 'support_admin', 'operations_admin', 'read_only'],
  'users.write': ['super_admin', 'operations_admin'],
  'withdrawals.read': ['super_admin', 'finance_admin', 'support_admin', 'read_only'],
  'withdrawals.decide': ['super_admin', 'finance_admin'],
  'withdrawals.pay': ['super_admin', 'finance_admin'],
  'finance.read': ['super_admin', 'finance_admin', 'read_only'],
  'finance.write': ['super_admin', 'finance_admin'],
  'ledger.read': ['super_admin', 'finance_admin', 'read_only'],
  'ledger.reverse': ['super_admin', 'finance_admin'],
  'providers.read': ['super_admin', 'finance_admin', 'operations_admin', 'read_only'],
  'providers.write': ['super_admin', 'operations_admin'],
  'support.read': ['super_admin', 'support_admin', 'operations_admin', 'read_only'],
  'support.write': ['super_admin', 'support_admin', 'operations_admin'],
  'notifications.write': ['super_admin', 'support_admin', 'operations_admin'],
  'settings.read': ['super_admin', 'finance_admin', 'operations_admin', 'read_only'],
  'settings.write': ['super_admin'],
  'roles.read': ['super_admin', 'read_only'],
  'roles.write': ['super_admin'],
  'audit.read': ['super_admin', 'finance_admin', 'read_only'],
  'policies.read': ['super_admin', 'support_admin', 'read_only'],
  'policies.write': ['super_admin'],
  'fraud.read': ['super_admin', 'finance_admin', 'operations_admin', 'read_only'],
  'mfa.self': ['super_admin', 'finance_admin', 'support_admin', 'operations_admin', 'read_only'],
  // Who has enrolled and who has not. Read-only, and it cannot enrol anyone.
  'mfa.read': ['super_admin', 'read_only'],
};

export const ALL_CAPABILITIES = Object.keys(CAPABILITIES);

/** The role an authenticated user acts with, or null when they are not an admin. */
export function adminRoleOf(user) {
  if (!user || user.role !== 'admin') return null;
  const role = user.admin_role ?? user.adminRole ?? null;
  return ADMIN_ROLES.includes(role) ? role : 'super_admin';
}

export function can(user, capability) {
  const role = adminRoleOf(user);
  if (!role) return false;
  const allowed = CAPABILITIES[capability];
  if (!allowed) return false;
  return allowed.includes(role);
}

/** Every capability this user holds, for the panel to draw itself. */
export function capabilitiesOf(user) {
  return ALL_CAPABILITIES.filter((capability) => can(user, capability));
}

/**
 * The rule the routes call. `requireAdmin` alone only proves "some admin"; this
 * proves the admin holds the capability the route performs.
 */
export function requireCapability(auth, capability) {
  if (!auth) throw errors.unauthorized();
  if (auth.user.role !== 'admin') throw errors.forbidden('Admin access required');
  const role = adminRoleOf(auth.user);
  if (!CAPABILITIES[capability]) throw errors.forbidden('Unknown capability');
  if (!CAPABILITIES[capability].includes(role)) {
    throw errors.forbidden(`Your admin role (${role}) cannot ${capability}`);
  }
  return auth.user;
}

export function isAdminRole(value) {
  return ADMIN_ROLES.includes(String(value));
}
