import { canAny, type Permission, type SessionUser } from './auth';

// A role may read a module without gaining its approval or posting permissions.
const access: Record<string, Permission[]> = {
  '/leads': ['lead:manage','survey:create'],
  '/projects': ['project:manage','estimate:create','pr:create','stock:manage','qc:manage','report:view'],
  '/estimates': ['estimate:create','report:view'],
  '/quotes': ['quote:create','quote:send','report:view'],
  '/sites': ['project:manage','site:manage','bast:manage','qc:manage'],
  '/ai/playground': ['settings:manage'],
  '/procurement/pr': ['pr:create','pr:approve'],
  '/procurement/po': ['po:create','po:approve','po:send','gr:create','report:view'],
  '/procurement/gr': ['gr:create','gr:post','si:match'],
  '/procurement/supplier-invoices': ['si:create','si:match','si:approve','ap:pay'],
  '/inventory': ['stock:manage','pr:create','production:report','bom:generate','estimate:create','report:view'],
  '/items': ['stock:manage','pr:create','bom:generate','estimate:create','production:report','report:view','master:manage'],
  '/warehouses': ['stock:manage','pr:create','report:view','master:manage'],
  '/work-orders': ['wo:manage','qc:manage','stock:manage'],
  '/qc': ['qc:manage','wo:manage'],
  '/site-reports': ['project:manage','qc:manage'],
  '/bast': ['bast:manage','qc:manage','invoice:create','lead:manage'],
  '/invoices': ['collection:manage','report:view'],
  '/finance/ar': ['collection:manage','report:view'],
  '/finance/payments': ['report:view'],
  '/finance/ap': ['report:view'],
  '/finance/supplier-payments': ['report:view'],
  '/labor-rates': ['estimate:create','pr:create','report:view','master:manage'],
  '/customers': ['lead:manage','collection:manage','master:manage'],
  '/suppliers': ['pr:create','si:match','master:manage'],
  '/accounting/journals': ['report:view','journal:create'],
};

const shared = new Set(['/','/account','/account/password','/dashboard','/logout','/search/documents']);

export function menuPermissions(path: string): Permission[] | undefined {
  const root = Object.keys(access).find(k => path===k || path.startsWith(k+'/'));
  return root ? access[root] : undefined;
}

export function canOpen(user: SessionUser, path: string, permission?: Permission | Permission[]) {
  const required = menuPermissions(path);
  if (required && !canAny(user, required)) return false;
  if (permission) return canAny(user, Array.isArray(permission) ? permission : [permission]);
  return !!required || shared.has(path);
}
