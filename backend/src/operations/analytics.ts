import type { DatabaseSync } from 'node:sqlite';

interface CostModel {
  perMinute: number;
  perReport: number;
  retryFactor: number;
}
export function activityReport(db: DatabaseSync, cost: CostModel) {
  // Aggregate locally over existing reservations. No additional tracking identifiers.
  return db.prepare(`
    WITH monthly AS (
      SELECT strftime('%Y-%m',created_at / 1000,'unixepoch') AS month, owner_id,
        SUM(CASE WHEN kind='audio' THEN units ELSE 0 END) / 60.0 AS minutes,
        SUM(CASE WHEN kind='generation' THEN units ELSE 0 END) AS reports
      FROM api_usage WHERE state<>'void' GROUP BY month, owner_id
    ), ranked AS (
      SELECT month,
        (minutes * ? + reports * ?) * ? AS estimated,
        LAG(month) OVER (PARTITION BY owner_id ORDER BY month) AS previous
      FROM monthly
    ), distribution AS (
      SELECT *, CUME_DIST() OVER (PARTITION BY month ORDER BY estimated) AS percentile
      FROM ranked
    )
    SELECT month, COUNT(*) AS active,
      COUNT(CASE WHEN previous = strftime('%Y-%m',month||'-01','-1 month') THEN 1 END) AS also_previous_month,
      ROUND(AVG(estimated),4) AS mean_eur, ROUND(MIN(estimated) FILTER (WHERE percentile>=0.95),4) AS p95_eur
    FROM distribution GROUP BY month ORDER BY month
  `).all(cost.perMinute,cost.perReport,cost.retryFactor);
}

export function supportReport(db: DatabaseSync) {
  // Repeated questions about the same topic are a proxy, not a confirmed reopening.
  return db.prepare(`
    WITH previous AS (
      SELECT topic, opened, closed,
        LAG(closed) OVER (PARTITION BY owner_id,topic ORDER BY opened,rowid) AS last_closed
      FROM support_requests
    )
    SELECT topic, COUNT(*) AS total, COUNT(closed) AS answered,
      COUNT(CASE WHEN julianday(opened)-julianday(last_closed) BETWEEN 0 AND 7 THEN 1 END) AS repeated_within_week,
      ROUND(AVG((julianday(closed)-julianday(opened))*24),1) AS hours
    FROM previous GROUP BY topic ORDER BY topic
  `).all();
}
