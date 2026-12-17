import type { Incident, Outcome, Runbook, TimelineEntry, ChatSession } from '../src/shared/types.ts';

const daysAgo = (days: number, extraMinutes = 0) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000 - extraMinutes * 60 * 1000).toISOString();

export const DEMO_RUNBOOKS: Runbook[] = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    name: 'PostgreSQL & PgBouncer Pool Recovery',
    steps: [
      'Check active vs idle-in-transaction connections via pg_stat_activity and PgBouncer SHOW POOLS',
      'Terminate long-running idle-in-transaction sessions exceeding 60s',
      'Increase PgBouncer default_pool_size or temporarily shed non-critical batch workers',
      'Verify checkout-api and orders-service connection wait latency drops below 15ms',
    ],
    success_rate: 92.5,
    times_used: 8,
    last_used: daysAgo(3),
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    name: 'Bad Deploy & Feature Flag Rapid Rollback',
    steps: [
      'Compare error rate spike timestamp against ArgoCD / GitHub deployment audit log',
      'Disable suspect feature flags in LaunchDarkly / Flagsmith before full rollback',
      'Execute Kubernetes rollout undo on the affected deployment',
      'Confirm HTTP 5xx rate returns below 0.1% and latency p99 stabilizes',
    ],
    success_rate: 95.0,
    times_used: 11,
    last_used: daysAgo(5),
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    name: 'Cache, Queue & Rate-Limit Shedding',
    steps: [
      'Inspect Redis memory fragmentation, eviction rate, or RabbitMQ/SQS queue depth',
      'Enable circuit breaker / edge rate limiting for noisy tenant IDs or retry storms',
      'Scale consumer pods horizontally and temporarily raise cache TTL or memory limits',
      'Monitor dead-letter queue drain rate and upstream latency',
    ],
    success_rate: 85.0,
    times_used: 6,
    last_used: daysAgo(9),
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    name: 'Edge TLS, DNS & Node Storage Remediation',
    steps: [
      'Validate TLS certificate chain expiration and CoreDNS / upstream resolver health',
      'Check node disk utilization (df -h) and rotated log / WAL accumulation',
      'Trigger cert-manager renewal, flush CoreDNS cache, or prune stale container images/logs',
      'Verify external synthetic probes return HTTP 200 across all regions',
    ],
    success_rate: 88.0,
    times_used: 5,
    last_used: daysAgo(12),
  },
];

export const DEMO_INCIDENTS: Incident[] = [
  {
    id: '22222222-2222-4222-8222-222222222201',
    title: 'Primary Postgres DB connection pool exhaustion during flash sale',
    date: daysAgo(3),
    severity: 'SEV1',
    services_affected: ['checkout-api', 'orders-service', 'pgbouncer-primary'],
    symptoms:
      'HTTP 503 across checkout endpoints. API pods logged connection acquisition timeouts after 5000ms while CPU on RDS primary remained under 35%.',
    error_signatures: [
      'FATAL: remaining connection slots are reserved',
      'QueuePool limit of size 20 overflow 10 reached',
      'timeout acquiring connection from pgbouncer',
    ],
    root_cause:
      'A newly added reporting cron held transactions open in idle-in-transaction state while waiting on an external webhook, exhausting all PgBouncer server connections.',
    resolution_steps: [
      'Run SHOW POOLS on PgBouncer admin console to confirm cl_waiting > 120 and sv_active = max',
      'Kill idle-in-transaction sessions older than 60s via pg_terminate_backend',
      'Scale down reporting-cron replicas to 0 to stop transaction leaks',
      'Bump PgBouncer default_pool_size from 40 to 75 and reload config',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111101',
    runbook_effective: 'yes',
    time_to_detect: 4,
    time_to_resolve: 18,
    tags: ['postgres', 'pgbouncer', 'connection-pool', 'timeout', 'db'],
    postmortem_lessons:
      'Never call external HTTP webhooks inside an open SQL transaction; enforce idle_in_transaction_session_timeout = 30000ms.',
    follow_up_actions: [
      'Set idle_in_transaction_session_timeout on primary role',
      'Add PgBouncer cl_waiting alert > 15',
    ],
    created_at: daysAgo(3),
  },
  {
    id: '22222222-2222-4222-8222-222222222202',
    title: 'Gradual Node.js heap memory leak causing OOMKill restarts in billing-worker',
    date: daysAgo(7),
    severity: 'SEV2',
    services_affected: ['billing-worker', 'invoice-pdf-service'],
    symptoms:
      'Pods entered CrashLoopBackOff every 4 hours with exit code 137. Heap snapshots showed unbounded growth in an in-memory request trace buffer.',
    error_signatures: [
      'JavaScript heap out of memory',
      'OOMKilled (Exit Code 137)',
      'Allocation failed - process out of memory',
    ],
    root_cause:
      'Telemetry middleware pushed full request payloads into a module-level Map keyed by traceId without TTL eviction when downstream S3 uploads timed out.',
    resolution_steps: [
      'Inspect kubectl describe pod and confirm lastState.terminated.reason = OOMKilled',
      'Capture heapdump on staging or check Prometheus nodejs_heap_size_used_bytes slope',
      'Temporarily set MAX_OLD_SPACE_SIZE=3072 and increase HPA maxReplicas to absorb restarts',
      'Deploy hotfix replacing unbounded Map with an LRU cache capped at 2,000 entries',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111102',
    runbook_effective: 'partial',
    time_to_detect: 22,
    time_to_resolve: 46,
    tags: ['memory-leak', 'oomkill', 'nodejs', 'heap', 'kubernetes'],
    postmortem_lessons:
      'In-process caches must use bounded LRU eviction and expose size metrics to Prometheus.',
    follow_up_actions: [
      'Add heap growth rate alert',
      'Audit all module-level Maps in worker services',
    ],
    created_at: daysAgo(7),
  },
  {
    id: '22222222-2222-4222-8222-222222222203',
    title: 'Bad deploy v2.41.0 introduced N+1 auth middleware regression',
    date: daysAgo(5),
    severity: 'SEV1',
    services_affected: ['api-gateway', 'auth-service', 'user-profile-api'],
    symptoms:
      'Immediately after production deploy v2.41.0, p99 latency jumped from 45ms to 4,200ms and 18% of requests returned 502 Bad Gateway.',
    error_signatures: [
      'upstream timed out (110: Connection timed out)',
      '502 Bad Gateway',
      'context deadline exceeded in AuthMiddleware',
    ],
    root_cause:
      'Release v2.41.0 disabled Redis token caching on a code path due to an inverted boolean check, forcing every gateway request to run 4 synchronous DB queries.',
    resolution_steps: [
      'Correlate spike onset in Grafana with ArgoCD sync history (deploy v2.41.0)',
      'Run kubectl rollout undo deployment/api-gateway -n prod',
      'Verify pod readiness probes pass and p99 latency drops below 60ms',
      'Freeze CI/CD merges until cache-hit unit test is added',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111102',
    runbook_effective: 'yes',
    time_to_detect: 2,
    time_to_resolve: 9,
    tags: ['bad-deploy', 'rollback', '502', 'latency', 'regression'],
    postmortem_lessons:
      'Automated canary analysis should halt rollout if p99 latency increases > 2x over baseline for 2 minutes.',
    follow_up_actions: [
      'Configure Argo Rollouts canary metric check',
      'Add integration test asserting Redis auth cache hit',
    ],
    created_at: daysAgo(5),
  },
  {
    id: '22222222-2222-4222-8222-222222222204',
    title: 'Expired TLS certificate on ingress-payments broke webhook callbacks',
    date: daysAgo(12),
    severity: 'SEV1',
    services_affected: ['ingress-payments', 'stripe-webhook-handler'],
    symptoms:
      'External payment webhooks failed TLS handshake. Synthetic monitors reported SSL certificate expired 14 minutes ago.',
    error_signatures: [
      'x509: certificate has expired or is not yet valid',
      'SSL_ERROR_EXPIRED_CERT_ALERT',
      'tls: bad certificate',
    ],
    root_cause:
      'cert-manager ACME HTTP-01 challenge failed silently 30 days prior because a WAF rule blocked /.well-known/acme-challenge/* paths.',
    resolution_steps: [
      'Verify live cert expiry via openssl s_client -connect payments.example.com:443',
      'Whitelist /.well-known/acme-challenge/ in Cloudflare WAF rule',
      'Delete stale CertificateRequest and trigger cmctl renew payments-tls',
      "Confirm new Let's Encrypt chain serves valid expiry +90d",
    ],
    runbook_id: '11111111-1111-4111-8111-111111111104',
    runbook_effective: 'yes',
    time_to_detect: 14,
    time_to_resolve: 24,
    tags: ['tls', 'ssl', 'certificate', 'expired', 'cert-manager', 'waf'],
    postmortem_lessons:
      'Alert at 21 days and 7 days before certificate expiration; monitor cert-manager Ready=False conditions.',
    follow_up_actions: [
      'Switch ACME solver to DNS-01',
      'Add Prometheus alert for certmanager_certificate_expiration_timestamp_seconds < 14d',
    ],
    created_at: daysAgo(12),
  },
  {
    id: '22222222-2222-4222-8222-222222222205',
    title: 'Redis maxmemory eviction storm invalidated active user sessions',
    date: daysAgo(9),
    severity: 'SEV2',
    services_affected: ['redis-session-cluster', 'web-app', 'sso-gateway'],
    symptoms:
      'Users randomly logged out every few minutes; Redis INFO stats showed evicted_keys climbing at 4,500 keys/sec.',
    error_signatures: [
      'OOM command not allowed when used memory > maxmemory',
      'SessionNotFoundError',
      'Redis evicted_keys spike',
    ],
    root_cause:
      'A marketing campaign pre-populated 12M product recommendation keys into the shared session Redis instance without TTL, triggering volatile-lru eviction.',
    resolution_steps: [
      'Connect to redis-cli and run INFO memory + INFO stats to confirm used_memory == maxmemory',
      'Isolate recommendation keys by scanning prefix rec:* and deleting non-session bulk keys',
      'Temporarily scale Redis instance memory tier from 8GB to 16GB',
      'Separate session store and feature cache into dedicated Redis clusters',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111103',
    runbook_effective: 'yes',
    time_to_detect: 6,
    time_to_resolve: 27,
    tags: ['redis', 'eviction', 'oom', 'sessions', 'cache'],
    postmortem_lessons:
      'Session Redis must run with noeviction policy and be strictly isolated from general application caches.',
    follow_up_actions: [
      'Provision dedicated Redis cluster for recommendations',
      'Enforce maxmemory-policy noeviction on session Redis',
    ],
    created_at: daysAgo(9),
  },
  {
    id: '22222222-2222-4222-8222-222222222206',
    title: 'CoreDNS lookup failures across EKS cluster caused inter-service outages',
    date: daysAgo(15),
    severity: 'SEV1',
    services_affected: ['coredns', 'checkout-api', 'inventory-service', 'notification-worker'],
    symptoms:
      'Widespread EAI_AGAIN and lookup timeouts across pods in us-east-1b while pods in us-east-1a remained intermittent.',
    error_signatures: [
      'getaddrinfo EAI_AGAIN',
      'dial tcp: lookup postgres.internal: i/o timeout',
      'SERVFAIL from CoreDNS',
    ],
    root_cause:
      'A CoreDNS ConfigMap update introduced a forwarding loop with VPC DNS after ndots:5 amplified external domain lookups past conntrack table limits.',
    resolution_steps: [
      'Check CoreDNS pod logs for loop detection or SERVFAIL bursts',
      'Inspect kube-system ConfigMap coredns and revert forward . /etc/resolv.conf change',
      'Restart CoreDNS deployment and enable NodeLocal DNSCache',
      'Verify dig @10.100.0.10 inventory-service.prod.svc.cluster.local resolves in < 3ms',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111104',
    runbook_effective: 'yes',
    time_to_detect: 5,
    time_to_resolve: 21,
    tags: ['dns', 'coredns', 'eai_again', 'kubernetes', 'network'],
    postmortem_lessons:
      'Deploy NodeLocal DNSCache on all worker nodes and run kubeval/conftest checks on CoreDNS ConfigMap PRs.',
    follow_up_actions: [
      'Roll out NodeLocal DNSCache daemonset',
      'Add synthetic DNS resolution latency probe',
    ],
    created_at: daysAgo(15),
  },
  {
    id: '22222222-2222-4222-8222-222222222207',
    title: 'Analytics Postgres replica disk 100% full from unarchived WAL segments',
    date: daysAgo(18),
    severity: 'SEV2',
    services_affected: ['postgres-analytics-replica', 'looker-bi', 'etl-pipeline'],
    symptoms:
      'Replica stopped accepting read queries and exited with No space left on device. Replication lag climbed past 3 hours.',
    error_signatures: [
      'PANIC: could not write to log file: No space left on device',
      'FATAL: disk full in pg_wal',
      'could not extend file: No space left on device',
    ],
    root_cause:
      'An orphaned physical replication slot left by a decommissioned Debezium connector prevented Postgres from recycling 180GB of WAL files.',
    resolution_steps: [
      'SSH / exec into host and verify df -h shows /var/lib/postgresql/data at 100%',
      'Query pg_replication_slots to identify inactive slot with active = false',
      "Drop inactive replication slot via pg_drop_replication_slot('debezium_legacy')",
      'Trigger CHECKPOINT and confirm pg_wal directory shrinks below 30% disk usage',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111104',
    runbook_effective: 'partial',
    time_to_detect: 11,
    time_to_resolve: 33,
    tags: ['disk-full', 'postgres', 'pg_wal', 'replication-slot', 'storage'],
    postmortem_lessons:
      'Set max_slot_wal_keep_size = 20GB to prevent stale replication slots from filling root volumes.',
    follow_up_actions: [
      'Configure max_slot_wal_keep_size on all Postgres instances',
      'Alert when disk usage > 80% or inactive slot > 1h',
    ],
    created_at: daysAgo(18),
  },
  {
    id: '22222222-2222-4222-8222-222222222208',
    title: 'Client SDK retry storm triggered API rate-limit cascade (429/503)',
    date: daysAgo(21),
    severity: 'SEV2',
    services_affected: ['public-api-edge', 'mobile-bff', 'rate-limiter'],
    symptoms:
      'Ingress traffic surged 14x within 90 seconds from mobile clients after a brief 5-second upstream blip. Legitimate traffic suffered 429 Too Many Requests.',
    error_signatures: [
      '429 Too Many Requests',
      'RateLimitExceeded for tenant_global',
      'upstream connect error or disconnect/reset before headers',
    ],
    root_cause:
      'Mobile SDK v3.8 retried 503 responses immediately in a tight loop without exponential backoff or jitter, creating a self-inflicted DDoS.',
    resolution_steps: [
      'Identify top offending User-Agent and IP prefixes in edge Envoy access logs',
      'Apply temporary edge WAF rule shedding requests from MobileSDK/3.8 with Retry-After: 60',
      'Temporarily raise token bucket burst limit for authenticated web traffic',
      'Push hotfix SDK v3.8.1 with jittered exponential backoff and circuit breaker',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111103',
    runbook_effective: 'yes',
    time_to_detect: 3,
    time_to_resolve: 19,
    tags: ['rate-limit', '429', 'retry-storm', 'ddos', 'envoy'],
    postmortem_lessons:
      'All client SDKs must implement jittered exponential backoff and honor Retry-After headers.',
    follow_up_actions: [
      'Enforce max 3 retries with jitter in mobile SDK',
      'Add per-client-version rate limit bucket at edge',
    ],
    created_at: daysAgo(21),
  },
  {
    id: '22222222-2222-4222-8222-222222222209',
    title: 'Order fulfillment RabbitMQ queue backlog exceeded 450,000 messages',
    date: daysAgo(25),
    severity: 'SEV2',
    services_affected: ['rabbitmq-prod', 'fulfillment-consumer', 'email-dispatcher'],
    symptoms:
      'Order confirmation emails and warehouse dispatch events delayed by 45+ minutes. Consumer CPU hovered near 5% despite 450k queued messages.',
    error_signatures: [
      'Channel prefetch limit reached',
      'Consumer ack timeout exceeded',
      'RabbitMQ queue_depth > 400000',
    ],
    root_cause:
      'A malformed payload in a single poison-pill message lacked a dead-letter exchange (DLX) route, causing unacked redelivery loops that blocked consumer prefetch slots.',
    resolution_steps: [
      'Inspect RabbitMQ management UI for high unacked count and zero ack rate on orders.fulfill',
      'Move poison-pill messages with delivery_count > 5 to orders.fulfill.dlq via shovel',
      'Scale fulfillment-consumer deployment from 6 to 18 replicas to drain backlog',
      'Configure x-dead-letter-exchange and max retry header on queue policy',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111103',
    runbook_effective: 'yes',
    time_to_detect: 9,
    time_to_resolve: 31,
    tags: ['queue', 'backlog', 'rabbitmq', 'poison-pill', 'dlq'],
    postmortem_lessons:
      'Every production queue must define a dead-letter exchange with max-delivery-count <= 5.',
    follow_up_actions: [
      'Add DLQ policy to all Terraform queue definitions',
      'Alert on consumer ack_rate == 0 while ready > 1000',
    ],
    created_at: daysAgo(25),
  },
  {
    id: '22222222-2222-4222-8222-222222222210',
    title: 'Misconfigured feature flag enabled debug SQL logging in production',
    date: daysAgo(29),
    severity: 'SEV3',
    services_affected: ['search-api', 'feature-flag-service', 'datadog-agent'],
    symptoms:
      'Search API latency doubled and log ingestion volume spiked 10x after a product manager toggled a flag meant only for staging.',
    error_signatures: [
      'LogBufferFull: dropping stdout lines',
      'feature_flag_eval: enable_verbose_sql_trace=true',
      'p95 latency degradation > 800ms',
    ],
    root_cause:
      'The flag enable_verbose_sql_trace had no environment guard and defaulted to true across all production pods when toggled in the UI.',
    resolution_steps: [
      'Audit recent feature flag changes in Flagsmith audit trail',
      'Revert enable_verbose_sql_trace to false in production environment immediately',
      'Verify search-api p95 latency returns to 90ms and Datadog log rate normalizes',
      'Lock debug flags behind environment-scoped RBAC approvals',
    ],
    runbook_id: '11111111-1111-4111-8111-111111111102',
    runbook_effective: 'yes',
    time_to_detect: 8,
    time_to_resolve: 12,
    tags: ['feature-flag', 'misconfiguration', 'logging', 'latency'],
    postmortem_lessons:
      'Production debug flags require two-person approval and automatic 30-minute TTL auto-revert.',
    follow_up_actions: [
      'Restrict prod flag edits for debug_* prefix',
      'Add Datadog log volume anomaly monitor',
    ],
    created_at: daysAgo(29),
  },
];

export const DEMO_OUTCOMES: Outcome[] = [
  {
    id: '33333333-3333-4333-8333-333333333301',
    incident_id: '22222222-2222-4222-8222-222222222201',
    suggestion_id: 'triage-pgbouncer-kill-idle',
    worked: true,
    notes: 'Terminating idle-in-transaction sessions restored checkout within 4 minutes.',
    created_at: daysAgo(3),
  },
  {
    id: '33333333-3333-4333-8333-333333333303',
    incident_id: '22222222-2222-4222-8222-222222222203',
    suggestion_id: 'triage-k8s-rollback',
    worked: true,
    notes: 'Instant kubectl rollout undo resolved 502s cleanly.',
    created_at: daysAgo(5),
  },
  {
    id: '33333333-3333-4333-8333-333333333302',
    incident_id: '22222222-2222-4222-8222-222222222202',
    suggestion_id: 'triage-scale-only',
    worked: false,
    notes: 'Scaling replicas alone only delayed OOMKill by 2 hours; LRU fix was required.',
    created_at: daysAgo(7),
  },
];

export const DEMO_TIMELINE_ENTRIES: TimelineEntry[] = [
  {
    id: '44444444-4444-4444-8444-444444444401',
    incident_id: '22222222-2222-4222-8222-222222222201',
    action: 'PagerDuty SEV1 triggered for checkout-api 503 spike',
    actor: 'pagerduty-bot',
    timestamp: daysAgo(3, 18),
  },
  {
    id: '44444444-4444-4444-8444-444444444402',
    incident_id: '22222222-2222-4222-8222-222222222201',
    action: 'Ran SHOW POOLS on PgBouncer; confirmed 140 waiting clients',
    actor: 'sre-oncall',
    timestamp: daysAgo(3, 12),
  },
  {
    id: '44444444-4444-4444-8444-444444444403',
    incident_id: '22222222-2222-4222-8222-222222222201',
    action: 'Terminated idle-in-transaction reporting queries and scaled reporting-cron to 0',
    actor: 'sre-oncall',
    timestamp: daysAgo(3, 6),
  },
  {
    id: '44444444-4444-4444-8444-444444444404',
    incident_id: '22222222-2222-4222-8222-222222222201',
    action: 'Checkout 503 rate returned to 0.00%; incident mitigated',
    actor: 'sre-oncall',
    timestamp: daysAgo(3, 0),
  },
];

export const DEMO_CHAT_SESSIONS: ChatSession[] = [];
