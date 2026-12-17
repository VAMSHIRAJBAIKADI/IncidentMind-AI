-- Incident Response Agent — Seed Data (4 Runbooks + 10 Realistic Sample Incidents + Outcomes + Timeline)
-- Paste and execute this after schema.sql in the Supabase SQL Editor.

insert into public.runbooks (id, name, steps, success_rate, times_used, last_used)
values
  (
    '11111111-1111-4111-8111-111111111101',
    'PostgreSQL & PgBouncer Pool Recovery',
    '[
      "Check active vs idle-in-transaction connections via pg_stat_activity and PgBouncer SHOW POOLS",
      "Terminate long-running idle-in-transaction sessions exceeding 60s",
      "Increase PgBouncer default_pool_size or temporarily shed non-critical batch workers",
      "Verify checkout-api and orders-service connection wait latency drops below 15ms"
    ]'::jsonb,
    92.50,
    8,
    now() - interval '3 days'
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'Bad Deploy & Feature Flag Rapid Rollback',
    '[
      "Compare error rate spike timestamp against ArgoCD / GitHub deployment audit log",
      "Disable suspect feature flags in LaunchDarkly / Flagsmith before full rollback",
      "Execute Kubernetes rollout undo on the affected deployment",
      "Confirm HTTP 5xx rate returns below 0.1% and latency p99 stabilizes"
    ]'::jsonb,
    95.00,
    11,
    now() - interval '5 days'
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'Cache, Queue & Rate-Limit Shedding',
    '[
      "Inspect Redis memory fragmentation, eviction rate, or RabbitMQ/SQS queue depth",
      "Enable circuit breaker / edge rate limiting for noisy tenant IDs or retry storms",
      "Scale consumer pods horizontally and temporarily raise cache TTL or memory limits",
      "Monitor dead-letter queue drain rate and upstream latency"
    ]'::jsonb,
    85.00,
    6,
    now() - interval '9 days'
  ),
  (
    '11111111-1111-4111-8111-111111111104',
    'Edge TLS, DNS & Node Storage Remediation',
    '[
      "Validate TLS certificate chain expiration and CoreDNS / upstream resolver health",
      "Check node disk utilization (df -h) and rotated log / WAL accumulation",
      "Trigger cert-manager renewal, flush CoreDNS cache, or prune stale container images/logs",
      "Verify external synthetic probes return HTTP 200 across all regions"
    ]'::jsonb,
    88.00,
    5,
    now() - interval '12 days'
  )
on conflict (id) do nothing;

insert into public.incidents (
  id, title, date, severity, services_affected, symptoms, error_signatures,
  root_cause, resolution_steps, runbook_id, runbook_effective,
  time_to_detect, time_to_resolve, tags, postmortem_lessons, follow_up_actions
)
values
  (
    '22222222-2222-4222-8222-222222222201',
    'Primary Postgres DB connection pool exhaustion during flash sale',
    now() - interval '3 days',
    'SEV1',
    '["checkout-api", "orders-service", "pgbouncer-primary"]'::jsonb,
    'HTTP 503 across checkout endpoints. API pods logged connection acquisition timeouts after 5000ms while CPU on RDS primary remained under 35%.',
    '["FATAL: remaining connection slots are reserved", "QueuePool limit of size 20 overflow 10 reached", "timeout acquiring connection from pgbouncer"]'::jsonb,
    'A newly added reporting cron held transactions open in idle-in-transaction state while waiting on an external webhook, exhausting all PgBouncer server connections.',
    '[
      "Run SHOW POOLS on PgBouncer admin console to confirm cl_waiting > 120 and sv_active = max",
      "Kill idle-in-transaction sessions older than 60s via pg_terminate_backend",
      "Scale down reporting-cron replicas to 0 to stop transaction leaks",
      "Bump PgBouncer default_pool_size from 40 to 75 and reload config"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111101',
    'yes',
    4,
    18,
    '["postgres", "pgbouncer", "connection-pool", "timeout", "db"]'::jsonb,
    'Never call external HTTP webhooks inside an open SQL transaction; enforce idle_in_transaction_session_timeout = 30000ms.',
    '["Set idle_in_transaction_session_timeout on primary role", "Add PgBouncer cl_waiting alert > 15"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222202',
    'Gradual Node.js heap memory leak causing OOMKill restarts in billing-worker',
    now() - interval '7 days',
    'SEV2',
    '["billing-worker", "invoice-pdf-service"]'::jsonb,
    'Pods entered CrashLoopBackOff every 4 hours with exit code 137. Heap snapshots showed unbounded growth in an in-memory request trace buffer.',
    '["JavaScript heap out of memory", "OOMKilled (Exit Code 137)", "Allocation failed - process out of memory"]'::jsonb,
    'Telemetry middleware pushed full request payloads into a module-level Map keyed by traceId without TTL eviction when downstream S3 uploads timed out.',
    '[
      "Inspect kubectl describe pod and confirm lastState.terminated.reason = OOMKilled",
      "Capture heapdump on staging or check Prometheus nodejs_heap_size_used_bytes slope",
      "Temporarily set MAX_OLD_SPACE_SIZE=3072 and increase HPA maxReplicas to absorb restarts",
      "Deploy hotfix replacing unbounded Map with an LRU cache capped at 2,000 entries"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111102',
    'partial',
    22,
    46,
    '["memory-leak", "oomkill", "nodejs", "heap", "kubernetes"]'::jsonb,
    'In-process caches must use bounded LRU eviction and expose size metrics to Prometheus.',
    '["Add heap growth rate alert", "Audit all module-level Maps in worker services"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222203',
    'Bad deploy v2.41.0 introduced N+1 auth middleware regression',
    now() - interval '5 days',
    'SEV1',
    '["api-gateway", "auth-service", "user-profile-api"]'::jsonb,
    'Immediately after production deploy v2.41.0, p99 latency jumped from 45ms to 4,200ms and 18% of requests returned 502 Bad Gateway.',
    '["upstream timed out (110: Connection timed out)", "502 Bad Gateway", "context deadline exceeded in AuthMiddleware"]'::jsonb,
    'Release v2.41.0 disabled Redis token caching on a code path due to an inverted boolean check, forcing every gateway request to run 4 synchronous DB queries.',
    '[
      "Correlate spike onset in Grafana with ArgoCD sync history (deploy v2.41.0)",
      "Run kubectl rollout undo deployment/api-gateway -n prod",
      "Verify pod readiness probes pass and p99 latency drops below 60ms",
      "Freeze CI/CD merges until cache-hit unit test is added"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111102',
    'yes',
    2,
    9,
    '["bad-deploy", "rollback", "502", "latency", "regression"]'::jsonb,
    'Automated canary analysis should halt rollout if p99 latency increases > 2x over baseline for 2 minutes.',
    '["Configure Argo Rollouts canary metric check", "Add integration test asserting Redis auth cache hit"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222204',
    'Expired TLS certificate on ingress-payments broke webhook callbacks',
    now() - interval '12 days',
    'SEV1',
    '["ingress-payments", "stripe-webhook-handler"]'::jsonb,
    'External payment webhooks failed TLS handshake. Synthetic monitors reported SSL certificate expired 14 minutes ago.',
    '["x509: certificate has expired or is not yet valid", "SSL_ERROR_EXPIRED_CERT_ALERT", "tls: bad certificate"]'::jsonb,
    'cert-manager ACME HTTP-01 challenge failed silently 30 days prior because a WAF rule blocked /.well-known/acme-challenge/* paths.',
    '[
      "Verify live cert expiry via openssl s_client -connect payments.example.com:443",
      "Whitelist /.well-known/acme-challenge/ in Cloudflare WAF rule",
      "Delete stale CertificateRequest and trigger cmctl renew payments-tls",
      "Confirm new Let''s Encrypt chain serves valid expiry +90d"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111104',
    'yes',
    14,
    24,
    '["tls", "ssl", "certificate", "expired", "cert-manager", "waf"]'::jsonb,
    'Alert at 21 days and 7 days before certificate expiration; monitor cert-manager Ready=False conditions.',
    '["Switch ACME solver to DNS-01", "Add Prometheus alert for certmanager_certificate_expiration_timestamp_seconds < 14d"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222205',
    'Redis maxmemory eviction storm invalidated active user sessions',
    now() - interval '9 days',
    'SEV2',
    '["redis-session-cluster", "web-app", "sso-gateway"]'::jsonb,
    'Users randomly logged out every few minutes; Redis INFO stats showed evicted_keys climbing at 4,500 keys/sec.',
    '["OOM command not allowed when used memory > maxmemory", "SessionNotFoundError", "Redis evicted_keys spike"]'::jsonb,
    'A marketing campaign pre-populated 12M product recommendation keys into the shared session Redis instance without TTL, triggering volatile-lru eviction.',
    '[
      "Connect to redis-cli and run INFO memory + INFO stats to confirm used_memory == maxmemory",
      "Isolate recommendation keys by scanning prefix rec:* and deleting non-session bulk keys",
      "Temporarily scale Redis instance memory tier from 8GB to 16GB",
      "Separate session store and feature cache into dedicated Redis clusters"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111103',
    'yes',
    6,
    27,
    '["redis", "eviction", "oom", "sessions", "cache"]'::jsonb,
    'Session Redis must run with noeviction policy and be strictly isolated from general application caches.',
    '["Provision dedicated Redis cluster for recommendations", "Enforce maxmemory-policy noeviction on session Redis"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222206',
    'CoreDNS lookup failures across EKS cluster caused inter-service outages',
    now() - interval '15 days',
    'SEV1',
    '["coredns", "checkout-api", "inventory-service", "notification-worker"]'::jsonb,
    'Widespread EAI_AGAIN and lookup timeouts across pods in us-east-1b while pods in us-east-1a remained intermittent.',
    '["getaddrinfo EAI_AGAIN", "dial tcp: lookup postgres.internal: i/o timeout", "SERVFAIL from CoreDNS"]'::jsonb,
    'A CoreDNS ConfigMap update introduced a forwarding loop with VPC DNS after ndots:5 amplified external domain lookups past conntrack table limits.',
    '[
      "Check CoreDNS pod logs for loop detection or SERVFAIL bursts",
      "Inspect kube-system ConfigMap coredns and revert forward . /etc/resolv.conf change",
      "Restart CoreDNS deployment and enable NodeLocal DNSCache",
      "Verify dig @10.100.0.10 inventory-service.prod.svc.cluster.local resolves in < 3ms"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111104',
    'yes',
    5,
    21,
    '["dns", "coredns", "eai_again", "kubernetes", "network"]'::jsonb,
    'Deploy NodeLocal DNSCache on all worker nodes and run kubeval/conftest checks on CoreDNS ConfigMap PRs.',
    '["Roll out NodeLocal DNSCache daemonset", "Add synthetic DNS resolution latency probe"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222207',
    'Analytics Postgres replica disk 100% full from unarchived WAL segments',
    now() - interval '18 days',
    'SEV2',
    '["postgres-analytics-replica", "looker-bi", "etl-pipeline"]'::jsonb,
    'Replica stopped accepting read queries and exited with No space left on device. Replication lag climbed past 3 hours.',
    '["PANIC: could not write to log file: No space left on device", "FATAL: disk full in pg_wal", "could not extend file: No space left on device"]'::jsonb,
    'An orphaned physical replication slot left by a decommissioned Debezium connector prevented Postgres from recycling 180GB of WAL files.',
    '[
      "SSH / exec into host and verify df -h shows /var/lib/postgresql/data at 100%",
      "Query pg_replication_slots to identify inactive slot with active = false",
      "Drop inactive replication slot via pg_drop_replication_slot(''debezium_legacy'')",
      "Trigger CHECKPOINT and confirm pg_wal directory shrinks below 30% disk usage"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111104',
    'partial',
    11,
    33,
    '["disk-full", "postgres", "pg_wal", "replication-slot", "storage"]'::jsonb,
    'Set max_slot_wal_keep_size = 20GB to prevent stale replication slots from filling root volumes.',
    '["Configure max_slot_wal_keep_size on all Postgres instances", "Alert when disk usage > 80% or inactive slot > 1h"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222208',
    'Client SDK retry storm triggered API rate-limit cascade (429/503)',
    now() - interval '21 days',
    'SEV2',
    '["public-api-edge", "mobile-bff", "rate-limiter"]'::jsonb,
    'Ingress traffic surged 14x within 90 seconds from mobile clients after a brief 5-second upstream blip. Legitimate traffic suffered 429 Too Many Requests.',
    '["429 Too Many Requests", "RateLimitExceeded for tenant_global", "upstream connect error or disconnect/reset before headers"]'::jsonb,
    'Mobile SDK v3.8 retried 503 responses immediately in a tight loop without exponential backoff or jitter, creating a self-inflicted DDoS.',
    '[
      "Identify top offending User-Agent and IP prefixes in edge Envoy access logs",
      "Apply temporary edge WAF rule shedding requests from MobileSDK/3.8 with Retry-After: 60",
      "Temporarily raise token bucket burst limit for authenticated web traffic",
      "Push hotfix SDK v3.8.1 with jittered exponential backoff and circuit breaker"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111103',
    'yes',
    3,
    19,
    '["rate-limit", "429", "retry-storm", "ddos", "envoy"]'::jsonb,
    'All client SDKs must implement jittered exponential backoff and honor Retry-After headers.',
    '["Enforce max 3 retries with jitter in mobile SDK", "Add per-client-version rate limit bucket at edge"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222209',
    'Order fulfillment RabbitMQ queue backlog exceeded 450,000 messages',
    now() - interval '25 days',
    'SEV2',
    '["rabbitmq-prod", "fulfillment-consumer", "email-dispatcher"]'::jsonb,
    'Order confirmation emails and warehouse dispatch events delayed by 45+ minutes. Consumer CPU hovered near 5% despite 450k queued messages.',
    '["Channel prefetch limit reached", "Consumer ack timeout exceeded", "RabbitMQ queue_depth > 400000"]'::jsonb,
    'A malformed payload in a single poison-pill message lacked a dead-letter exchange (DLX) route, causing unacked redelivery loops that blocked consumer prefetch slots.',
    '[
      "Inspect RabbitMQ management UI for high unacked count and zero ack rate on orders.fulfill",
      "Move poison-pill messages with delivery_count > 5 to orders.fulfill.dlq via shovel",
      "Scale fulfillment-consumer deployment from 6 to 18 replicas to drain backlog",
      "Configure x-dead-letter-exchange and max retry header on queue policy"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111103',
    'yes',
    9,
    31,
    '["queue", "backlog", "rabbitmq", "poison-pill", "dlq"]'::jsonb,
    'Every production queue must define a dead-letter exchange with max-delivery-count <= 5.',
    '["Add DLQ policy to all Terraform queue definitions", "Alert on consumer ack_rate == 0 while ready > 1000"]'::jsonb
  ),
  (
    '22222222-2222-4222-8222-222222222210',
    'Misconfigured feature flag enabled debug SQL logging in production',
    now() - interval '29 days',
    'SEV3',
    '["search-api", "feature-flag-service", "datadog-agent"]'::jsonb,
    'Search API latency doubled and log ingestion volume spiked 10x after a product manager toggled a flag meant only for staging.',
    '["LogBufferFull: dropping stdout lines", "feature_flag_eval: enable_verbose_sql_trace=true", "p95 latency degradation > 800ms"]'::jsonb,
    'The flag enable_verbose_sql_trace had no environment guard and defaulted to true across all production pods when toggled in the UI.',
    '[
      "Audit recent feature flag changes in Flagsmith audit trail",
      "Revert enable_verbose_sql_trace to false in production environment immediately",
      "Verify search-api p95 latency returns to 90ms and Datadog log rate normalizes",
      "Lock debug flags behind environment-scoped RBAC approvals"
    ]'::jsonb,
    '11111111-1111-4111-8111-111111111102',
    'yes',
    8,
    12,
    '["feature-flag", "misconfiguration", "logging", "latency"]'::jsonb,
    'Production debug flags require two-person approval and automatic 30-minute TTL auto-revert.',
    '["Restrict prod flag edits for debug_* prefix", "Add Datadog log volume anomaly monitor"]'::jsonb
  )
on conflict (id) do nothing;

insert into public.outcomes (id, incident_id, suggestion_id, worked, notes, created_at)
values
  ('33333333-3333-4333-8333-333333333301', '22222222-2222-4222-8222-222222222201', 'triage-pgbouncer-kill-idle', true, 'Terminating idle-in-transaction sessions restored checkout within 4 minutes.', now() - interval '3 days'),
  ('33333333-3333-4333-8333-333333333303', '22222222-2222-4222-8222-222222222203', 'triage-k8s-rollback', true, 'Instant kubectl rollout undo resolved 502s cleanly.', now() - interval '5 days'),
  ('33333333-3333-4333-8333-333333333302', '22222222-2222-4222-8222-222222222202', 'triage-scale-only', false, 'Scaling replicas alone only delayed OOMKill by 2 hours; LRU fix was required.', now() - interval '7 days')
on conflict (id) do nothing;

insert into public.timeline_entries (id, incident_id, action, actor, timestamp)
values
  ('44444444-4444-4444-8444-444444444401', '22222222-2222-4222-8222-222222222201', 'PagerDuty SEV1 triggered for checkout-api 503 spike', 'pagerduty-bot', now() - interval '3 days' - interval '18 minutes'),
  ('44444444-4444-4444-8444-444444444402', '22222222-2222-4222-8222-222222222201', 'Ran SHOW POOLS on PgBouncer; confirmed 140 waiting clients', 'sre-oncall', now() - interval '3 days' - interval '12 minutes'),
  ('44444444-4444-4444-8444-444444444403', '22222222-2222-4222-8222-222222222201', 'Terminated idle-in-transaction reporting queries and scaled reporting-cron to 0', 'sre-oncall', now() - interval '3 days' - interval '6 minutes'),
  ('44444444-4444-4444-8444-444444444404', '22222222-2222-4222-8222-222222222201', 'Checkout 503 rate returned to 0.00%; incident mitigated', 'sre-oncall', now() - interval '3 days')
on conflict (id) do nothing;
