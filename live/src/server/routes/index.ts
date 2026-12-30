import { playgroundRoutes } from '../modules/playground';
import { workshopRoutes } from "../modules/workshop";
/** Agregasi seluruh route aplikasi. Urutan penting: route statis lebih dulu daripada route dinamis. */
import type { Route } from '../ctx';
import { coreRoutes } from '../modules/core';
import { masterRoutes } from '../modules/master';
import { adminRoutes } from '../modules/admin';
import { crmRoutes } from '../modules/crm';
import { salesRoutes } from '../modules/sales';
import { procurementRoutes } from '../modules/procurement';
import { warehouseRoutes } from '../modules/warehouse';
import { qualityRoutes } from '../modules/quality';
import { billingRoutes } from '../modules/billing';
import { accountingRoutes } from '../modules/accounting';
import { whatsappRoutes } from '../modules/whatsapp';

export const allRoutes: Route[] = [
  ...coreRoutes,
  ...playgroundRoutes,
  ...workshopRoutes,
  ...masterRoutes,
  ...adminRoutes,
  ...crmRoutes,
  ...salesRoutes,
  ...procurementRoutes,
  ...warehouseRoutes,
  ...qualityRoutes,
  ...billingRoutes,
  ...accountingRoutes,
  ...whatsappRoutes,
];
