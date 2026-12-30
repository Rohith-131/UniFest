import type { PrismaClient } from '@prisma/client';
import type { AdminDashboardData } from '@fest/shared';
import { AppError } from '../../lib/errors.js';
import { getIstDateString } from '../../lib/tokens.js';
import { queryDashboardAggregates } from './queries.js';

export function createDashboardService(prisma: PrismaClient, clock?: () => Date) {
  const getNow = () => (clock ? clock() : new Date());

  return {
    async getAdminDashboard(dayParam?: string): Promise<AdminDashboardData> {
      const now = getNow();
      const dayStr = dayParam ?? getIstDateString(now);

      const dayStartUtc = new Date(`${dayStr}T00:00:00+05:30`);
      if (Number.isNaN(dayStartUtc.getTime())) {
        throw new AppError(400, 'INVALID_DAY', 'Invalid day parameter; expected YYYY-MM-DD');
      }
      const dayEndUtc = new Date(dayStartUtc.getTime() + 24 * 60 * 60 * 1000);

      const agg = await queryDashboardAggregates(prisma, dayStr, dayStartUtc, dayEndUtc);

      const salesByHour = new Map<number, number>();
      for (const r of agg.hourlySalesRows) {
        salesByHour.set(Number(r.hr), Number(r.net_paise));
      }

      const admissionsByHour = new Map<number, number>();
      for (const r of agg.hourlyAdmissionsRows) {
        admissionsByHour.set(Number(r.hr), Number(r.admissions));
      }

      const hourly = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        netSalesPaise: salesByHour.get(hour) ?? 0,
        admissions: admissionsByHour.get(hour) ?? 0,
      }));

      const grossSalesPaise = Number(agg.sales.gross_paise);
      const reversalsPaise = Number(agg.sales.reversals_paise);

      return {
        day: dayStr,
        generatedAt: now.toISOString(),
        counts: {
          pendingBookings: Number(agg.pendingCounts.pending_bookings),
          pendingAccounts: Number(agg.pendingCounts.pending_accounts),
          bookingsThatDay: Number(agg.dayBookings.cnt),
          netSalesPaise: grossSalesPaise - reversalsPaise,
          grossSalesPaise,
          reversalsPaise,
          redemptions: Number(agg.redemptions.cnt),
          footfallTotal: Number(agg.footfall.total),
          footfallStudents: Number(agg.footfall.students),
          footfallGuests: Number(agg.footfall.guests),
        },
        hourly,
        pendingBookingQueue: agg.pendingBookingQueue.map((b) => ({
          id: b.id,
          purpose: b.purpose,
          venueName: b.venue.name,
          clubName: b.club.name,
          startsAt: b.startsAt.toISOString(),
        })),
        pendingAccountQueue: agg.pendingAccountQueue.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role.name,
          createdAt: u.createdAt.toISOString(),
        })),
        recentActivity: agg.recentAudit.map((a) => ({
          id: a.id.toString(),
          action: a.action,
          entityType: a.entityType,
          actorName: a.actor?.name ?? null,
          actorEmail: a.actor?.email ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    },
  };
}
