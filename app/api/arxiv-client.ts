const MIN_INTERVAL_MS = 3000;
const CACHE_TTL_MS = 10 * 60 * 1000;
// 429時の追加リトライ回数（初回リクエストは含めない）。arXivは既に1リクエスト3秒間隔を
// 求めているため、待ち時間を積み増しすぎるとVercelの実行時間上限に近づく点に注意。
const MAX_RETRIES_ON_429 = 1;
const BASE_BACKOFF_MS = 3000;
const MAX_BACKOFF_MS = 6000;

// arXiv's API etiquette (https://info.arxiv.org/help/api/user-manual.html#Terms)
// asks for no more than one request every 3 seconds and a descriptive
// User-Agent identifying the client.
const USER_AGENT = "paper-app/0.1 (personal project; https://info.arxiv.org/help/api/index.html)";

type CacheEntry = {
  expiresAt: number;
  xml: string;
};

const cache = new Map<string, CacheEntry>();

let queue: Promise<void> = Promise.resolve();
let lastRequestAt = 0;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function throttle<T>(task: () => Promise<T>): Promise<T> {
  const previous = queue;
  let release!: () => void;
  queue = new Promise((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL_MS - Date.now());
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    return await task();
  } finally {
    release();
  }
}

// 429時の待ち時間を計算する。Retry-Afterヘッダーがあれば優先し、なければ
// 指数バックオフ（+ジッター）を使う（semantic-scholar-cache.tsと同じ考え方）。
function backoffDelayMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, MAX_BACKOFF_MS);
    }
  }

  const exponential = BASE_BACKOFF_MS * 2 ** attempt;
  const jitter = Math.random() * BASE_BACKOFF_MS;
  return Math.min(exponential + jitter, MAX_BACKOFF_MS);
}

export async function fetchArxiv(url: string): Promise<{ ok: boolean; status: number; xml: string }> {
  const cached = cache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, status: 200, xml: cached.xml };
  }

  let response = await throttle(() => fetch(url, { headers: { "User-Agent": USER_AGENT } }));

  // Vercelは共有のアウトバウンドIPを使うため、他のプロジェクトの通信と合算されて
  // 429になることがある。数秒待って1回だけ再試行し、一時的な混雑を吸収する。
  for (let attempt = 0; attempt < MAX_RETRIES_ON_429 && response.status === 429; attempt++) {
    console.error(
      `[arxiv-client] 429 received, retrying (attempt ${attempt + 1}/${MAX_RETRIES_ON_429})`,
      { url },
    );
    await sleep(backoffDelayMs(attempt, response.headers.get("retry-after")));
    response = await throttle(() => fetch(url, { headers: { "User-Agent": USER_AGENT } }));
  }

  const xml = await response.text();

  if (response.ok) {
    cache.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, xml });
  } else {
    console.error(`[arxiv-client] request failed with status ${response.status}`, { url });
  }

  return { ok: response.ok, status: response.status, xml };
}
