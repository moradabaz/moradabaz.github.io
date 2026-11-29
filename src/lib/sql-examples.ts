export const dailyOrders7dSql = `WITH latest_orders AS (
  SELECT * FROM orders
  QUALIFY ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY _loaded_at DESC) = 1
), orders_per_day AS (
  SELECT CAST(order_ts_utc AS DATE) AS order_dt, COUNT(*) AS order_count
  FROM latest_orders WHERE status = 'paid'
  GROUP BY 1
), calendar AS (
  SELECT CAST(UNNEST(GENERATE_SERIES(d0, d1, INTERVAL 1 DAY)) AS DATE) AS day
  FROM (SELECT MIN(order_dt) AS d0, MAX(order_dt) AS d1 FROM orders_per_day)
), daily AS (
  SELECT c.day, COALESCE(o.order_count, 0) AS order_count
  FROM calendar c LEFT JOIN orders_per_day o ON o.order_dt = c.day
)
SELECT day, order_count,
  AVG(order_count) OVER (
    ORDER BY day
    RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW
  ) AS moving_avg_7d
FROM daily
ORDER BY day;`;
