import type { PrismaClient } from '@prisma/client';

export async function queryDashboardAggregates(
  prisma: PrismaClient,
  dayStr: string,
  dayStartUtc: Date,
  dayEndUtc: Date
) {
  const [
    pendingCounts,
    dayBookings,
    salesRows,
    redemptionsRows,
    footfallRows,
    hourlySalesRows,
    hourlyAdmissionsRows,
    pendingBookingQueue,
    pendingAccountQueue,
    recentAudit,
  ] = await Promise.all([
    prisma.$queryRaw<Array<{ pending_bookings: bigint; pending_accounts: bigint }>>`
      SELECT
        (SELECT COUNT(*) FROM bookings WHERE status = 'pending') AS pending_bookings,
        (SELECT COUNT(*) FROM users WHERE status = 'pending') AS pending_accounts
    `,
    prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt
      FROM bookings
      WHERE status = 'approved'
        AND starts_at < ${dayEndUtc}
        AND ends_at > ${dayStartUtc}
    `,
    prisma.$queryRaw<Array<{ gross_paise: bigint; reversals_paise: bigint }>>`
      SELECT
        COALESCE(SUM(amount) FILTER (WHERE type = 'payment'), 0) AS gross_paise,
        COALESCE(SUM(amount) FILTER (WHERE type = 'reversal'), 0) AS reversals_paise
      FROM ledger_transactions
      WHERE created_at >= ${dayStartUtc}
        AND created_at < ${dayEndUtc}
        AND type IN ('payment', 'reversal')
    `,
    prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) AS cnt
      FROM payment_requests
      WHERE collected_at >= ${dayStartUtc}
        AND collected_at < ${dayEndUtc}
    `,
    prisma.$queryRaw<Array<{ total: bigint; students: bigint; guests: bigint }>>`
      SELECT
        COUNT(DISTINCT c.pass_id) AS total,
        COUNT(DISTINCT c.pass_id) FILTER (WHERE p.user_id IS NOT NULL) AS students,
        COUNT(DISTINCT c.pass_id) FILTER (WHERE p.invitation_id IS NOT NULL) AS guests
      FROM checkins c
      JOIN passes p ON p.id = c.pass_id
      WHERE c.fest_day = ${dayStr}::date
    `,
    prisma.$queryRaw<Array<{ hr: number; net_paise: bigint }>>`
      SELECT
        EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Kolkata')::int AS hr,
        COALESCE(
          SUM(CASE WHEN type = 'payment' THEN amount WHEN type = 'reversal' THEN -amount ELSE 0 END),
          0
        ) AS net_paise
      FROM ledger_transactions
      WHERE created_at >= ${dayStartUtc}
        AND created_at < ${dayEndUtc}
        AND type IN ('payment', 'reversal')
      GROUP BY hr
      ORDER BY hr ASC
    `,
    prisma.$queryRaw<Array<{ hr: number; admissions: bigint }>>`
      SELECT
        EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Kolkata')::int AS hr,
        COUNT(*) AS admissions
      FROM checkins
      WHERE fest_day = ${dayStr}::date
      GROUP BY hr
      ORDER BY hr ASC
    `,
    prisma.booking.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 5,
      include: {
        venue: { select: { name: true } },
        club: { select: { name: true } },
      },
    }),
    prisma.user.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 5,
      include: { role: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      orderBy: { id: 'desc' },
      take: 15,
      include: {
        actor: { select: { name: true, email: true } },
      },
    }),
  ]);

  return {
    pendingCounts: pendingCounts[0]!,
    dayBookings: dayBookings[0]!,
    sales: salesRows[0]!,
    redemptions: redemptionsRows[0]!,
    footfall: footfallRows[0]!,
    hourlySalesRows,
    hourlyAdmissionsRows,
    pendingBookingQueue,
    pendingAccountQueue,
    recentAudit,
  };
}
