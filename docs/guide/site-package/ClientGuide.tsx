import { useEffect, useMemo, useState } from 'react';

/**
 * The client guide page — /client-guide/
 *
 * The shop owner can download the printed guide (PDF) in three languages, see
 * the six steps a new shop does first, and SEARCH the whole guide text in the
 * browser without opening the PDF.
 *
 * Everything it shows comes from two JSON files that `npm run guide:publish`
 * generates from the app's own guide source:
 *
 *   /downloads/guide.json          the manifest (real size, version, date)
 *   /downloads/guide-content.en.json  the English text, step by step
 *   /downloads/guide-content.ro.json  the Roman English text, step by step
 *
 * The QR code is an SVG generated OFFLINE by the publish script (no third-party
 * QR API is ever called), so the page never leaks the visitor to another host
 * and still works when the site is copied onto a USB stick.
 */

const DOWNLOADS = '/downloads';
const PAGE_URL = 'https://rokarpos.co.uk/client-guide/';

interface GuideFile {
  id: string;
  label: string;
  file: string;
  bytes: number;
  sizeMB: number;
  url: string;
}

interface GuideManifest {
  version: string;
  buildDate: string;
  generatedAt: string;
  siteUrl: string;
  cacheKey: string;
  files: GuideFile[];
}

interface GuideStep {
  id: string;
  no: number;
  label: string;
  action: string;
  result: string;
  shortcut: string;
  tip: string;
  warning: string;
  page: string;
  route: string;
  role: string;
}

interface GuideSection {
  id: string;
  title: string;
  steps: GuideStep[];
}

interface GuideChapter {
  id: string;
  title: string;
  intro: string;
  recap: string;
  sections: GuideSection[];
}

interface GuideContent {
  language: 'en' | 'ro';
  label: string;
  quickStart: { id: string; label: string; action: string }[];
  chapters: GuideChapter[];
}

const COPY = {
  en: {
    eyebrow: 'Client Guide',
    title: 'The Rokar POS client guide',
    lead: 'A printed guide for the shop owner and the cashier: every screen, step by step, with the exact button names. Download it, print it, and keep it by the till.',
    downloadTitle: 'Download the guide',
    versionLabel: 'Guide version',
    buildDateLabel: 'Built on',
    quickStartTitle: 'Quick start',
    quickStartLead: 'The six things a new shop does first.',
    searchTitle: 'Search the guide',
    searchPlaceholder: 'Search a screen, a button or a step…',
    searchLabel: 'Search the guide text',
    noResults: 'No step matches that search.',
    noResultsHint: 'Try a shorter word — the search looks at the screen name, the button name and the action.',
    stepsTitle: 'Every step',
    stepsLead: 'The same text as the PDF, in the browser.',
    resultLabel: 'You should see',
    shortcutLabel: 'Shortcut',
    roleLabel: 'Who can do this',
    tipLabel: 'Tip',
    warningLabel: 'Note',
    qrTitle: 'Open it on a phone',
    qrLead: 'Scan this code with the phone camera to open this page. The code was drawn offline — no external service was called.',
    qrAlt: 'QR code that opens the Rokar POS client guide page',
    qrDownload: 'Save the QR code (SVG)',
    inAppTitle: 'Already installed?',
    inAppLead: 'In the desktop app the guide opens from Help → Client Guide (PDF), and from the F1 shortcut dialog.',
    backHome: 'Back to the home page',
    langLabel: 'Guide language',
    english: 'English',
    roman: 'Roman English',
  },
  ro: {
    eyebrow: 'Client Guide',
    title: 'Rokar POS client guide',
    lead: 'Dukaan owner aur cashier ke liye printed guide: har screen, step by step, aur buttons ke asli naam. Download karein, print karein, aur till ke paas rakhein.',
    downloadTitle: 'Guide download karein',
    versionLabel: 'Guide version',
    buildDateLabel: 'Banaya gaya',
    quickStartTitle: 'Quick start',
    quickStartLead: 'Nayi dukaan pehle yeh chhe kaam karti hai.',
    searchTitle: 'Guide search karein',
    searchPlaceholder: 'Screen, button ya step search karein…',
    searchLabel: 'Guide text search karein',
    noResults: 'Is search se koi step nahi mila.',
    noResultsHint: 'Chhota lafz likhein — search screen ke naam, button ke naam aur action mein dekhta hai.',
    stepsTitle: 'Har step',
    stepsLead: 'Wohi text jo PDF mein hai, browser mein.',
    resultLabel: 'Aapko yeh dikhna chahiye',
    shortcutLabel: 'Shortcut',
    roleLabel: 'Kaun kar sakta hai',
    tipLabel: 'Tip',
    warningLabel: 'Note',
    qrTitle: 'Phone par kholein',
    qrLead: 'Phone camera se scan karke yeh page kholein. Code offline banaya gaya hai — koi bahri service call nahi hui.',
    qrAlt: 'QR code jo Rokar POS client guide page kholta hai',
    qrDownload: 'QR code save karein (SVG)',
    inAppTitle: 'Pehle se install hai?',
    inAppLead: 'Desktop app mein guide Help → Client Guide (PDF) se khulta hai, aur F1 shortcut dialog se bhi.',
    backHome: 'Home page par wapas',
    langLabel: 'Guide language',
    english: 'English',
    roman: 'Roman English',
  },
} as const;

type Lang = keyof typeof COPY;

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export default function ClientGuide() {
  const [lang, setLang] = useState<Lang>('en');
  const [manifest, setManifest] = useState<GuideManifest | null>(null);
  const [content, setContent] = useState<GuideContent | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const copy = COPY[lang];

  // The manifest (real file sizes, version, build date).
  useEffect(() => {
    let alive = true;
    fetch(`${DOWNLOADS}/guide.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`guide.json → HTTP ${r.status}`);
        return r.json();
      })
      .then((data: GuideManifest) => {
        if (alive) setManifest(data);
      })
      .catch(() => {
        if (alive) {
          setError(
            'The guide files are not published yet. Run `npm run guide:publish` in the app repo.',
          );
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // The searchable text for the chosen language.
  useEffect(() => {
    let alive = true;
    setContent(null);
    fetch(`${DOWNLOADS}/guide-content.${lang}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`guide-content.${lang}.json → HTTP ${r.status}`);
        return r.json();
      })
      .then((data: GuideContent) => {
        if (alive) setContent(data);
      })
      .catch(() => {
        if (alive) setError('The guide text could not be loaded.');
      });
    return () => {
      alive = false;
    };
  }, [lang]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  /**
   * This page's own title and social tags.
   *
   * The home page's tags are baked into index.html, and a client-rendered page
   * cannot replace them by rendering a <title> — the browser keeps the FIRST
   * title in the document. So the page sets them itself, and puts the old ones
   * back when it goes away.
   */
  useEffect(() => {
    const previousTitle = document.title;

    const setMeta = (tag: 'meta' | 'link', selector: string, attrs: Record<string, string>) => {
      let el = document.head.querySelector(selector);
      if (!el) {
        el = document.createElement(tag);
        document.head.appendChild(el);
      }
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    };

    document.title = `Client Guide (PDF) — Rokar POS ${manifest?.version || ''}`.trim();
    setMeta('meta', 'meta[name="description"]', {
      name: 'description',
      content:
        'Download the Rokar POS client guide as a PDF in English or Roman English, and search the whole guide in your browser.',
    });
    setMeta('meta', 'meta[property="og:title"]', {
      property: 'og:title',
      content: 'Rokar POS Client Guide (PDF)',
    });
    setMeta('meta', 'meta[property="og:description"]', {
      property: 'og:description',
      content:
        'The printed guide for the shop owner and the cashier — every screen, step by step.',
    });
    setMeta('meta', 'meta[property="og:url"]', { property: 'og:url', content: PAGE_URL });
    setMeta('meta', 'meta[property="og:type"]', { property: 'og:type', content: 'website' });
    setMeta('meta', 'meta[property="og:image"]', {
      property: 'og:image',
      content: 'https://rokarpos.co.uk/og-cover.png',
    });
    setMeta('link', 'link[rel="canonical"]', { rel: 'canonical', href: PAGE_URL });

    return () => {
      document.title = previousTitle;
    };
  }, [manifest?.version]);

  const needle = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!content) return [];
    if (!needle) return content.chapters;
    return content.chapters
      .map((ch) => ({
        ...ch,
        sections: ch.sections
          .map((s) => ({
            ...s,
            steps: s.steps.filter((step) =>
              [step.label, step.action, step.result, step.page, step.route]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(needle)),
            ),
          }))
          .filter((s) => s.steps.length > 0),
      }))
      .filter((ch) => ch.sections.length > 0);
  }, [content, needle]);

  const matchCount = filtered.reduce(
    (n, ch) => n + ch.sections.reduce((m, s) => m + s.steps.length, 0),
    0,
  );

  const cacheKey = manifest?.cacheKey || '';

  return (
    <>
      <title>Client Guide (PDF) — Rokar POS {manifest?.version || ''}</title>
      <meta
        name="description"
        content="Download the Rokar POS client guide as a PDF in English or Roman English, and search the whole guide in your browser."
      />
      <meta property="og:title" content="Rokar POS Client Guide (PDF)" />
      <meta
        property="og:description"
        content="The printed guide for the shop owner and the cashier — every screen, step by step."
      />
      <meta property="og:url" content={PAGE_URL} />
      <meta property="og:type" content="website" />
      <link rel="canonical" href={PAGE_URL} />

      <main id="main" className="guide-page">
        <div className="container">
          <header className="guide-header">
            <span className="eyebrow">{copy.eyebrow}</span>
            <h1>{copy.title}</h1>
            <p className="lead">{copy.lead}</p>
            <p className="guide-meta">
              {copy.versionLabel}: <b>{manifest?.version || '—'}</b>
              {manifest?.buildDate ? (
                <>
                  {' · '}
                  {copy.buildDateLabel}: <b>{formatDate(manifest.buildDate)}</b>
                </>
              ) : null}
            </p>
          </header>

          {error && (
            <p className="guide-error" role="alert">
              {error}
            </p>
          )}

          {/* ── the three PDFs ── */}
          <section className="guide-downloads" aria-labelledby="guide-downloads-heading">
            <h2 id="guide-downloads-heading">{copy.downloadTitle}</h2>
            <ul className="guide-file-list">
              {(manifest?.files || []).map((f) => (
                <li key={f.id}>
                  <a
                    className="btn btn-primary guide-file"
                    href={`${f.url}${cacheKey ? `?v=${cacheKey}` : ''}`}
                    download
                    type="application/pdf"
                  >
                    <span className="guide-file-name">{f.label}</span>
                    <span className="guide-file-meta">
                      PDF · {formatBytes(f.bytes)} · v{manifest?.version}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            <p className="guide-note">
              {copy.inAppTitle} {copy.inAppLead}
            </p>
          </section>

          {/* ── quick start ── */}
          {content && content.quickStart.length > 0 && (
            <section className="guide-quick" aria-labelledby="guide-quick-heading">
              <h2 id="guide-quick-heading">{copy.quickStartTitle}</h2>
              <p className="muted">{copy.quickStartLead}</p>
              <ol className="guide-quick-list">
                {content.quickStart.map((q) => (
                  <li key={q.id}>
                    <b>{q.label}</b>
                    <span>{q.action}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* ── search ── */}
          <section className="guide-search" aria-labelledby="guide-search-heading">
            <h2 id="guide-search-heading">{copy.searchTitle}</h2>
            <div className="guide-search-bar">
              <label className="guide-search-label" htmlFor="guide-search-input">
                {copy.searchLabel}
              </label>
              <input
                id="guide-search-input"
                className="guide-search-input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
              />
              <div className="guide-lang-toggle" role="group" aria-label={copy.langLabel}>
                <button
                  type="button"
                  className={`guide-lang-btn ${lang === 'en' ? 'active' : ''}`}
                  aria-pressed={lang === 'en'}
                  onClick={() => setLang('en')}
                >
                  {copy.english}
                </button>
                <button
                  type="button"
                  className={`guide-lang-btn ${lang === 'ro' ? 'active' : ''}`}
                  aria-pressed={lang === 'ro'}
                  onClick={() => setLang('ro')}
                >
                  {copy.roman}
                </button>
              </div>
            </div>

            {needle && content && (
              <p className="muted" role="status">
                {matchCount} step{matchCount === 1 ? '' : 's'} found.
              </p>
            )}

            {needle && matchCount === 0 && (
              <p className="muted">
                {copy.noResults} {copy.noResultsHint}
              </p>
            )}

            {/* ── every step ── */}
            <div className="guide-steps">
              {filtered.map((ch) => (
                <article className="guide-chapter" key={ch.id}>
                  <h3>{ch.title}</h3>
                  {ch.intro && <p className="muted">{ch.intro}</p>}
                  {ch.sections.map((s) => (
                    <section className="guide-section" key={s.id}>
                      <h4>{s.title}</h4>
                      <ol className="guide-step-list">
                        {s.steps.map((step) => (
                          <li key={step.id} className="guide-step">
                            <p className="guide-step-label">
                              <b>{step.label}</b>
                              {step.page ? <span className="guide-step-page">{step.page}</span> : null}
                            </p>
                            <p className="guide-step-action">{step.action}</p>
                            {step.result && (
                              <p className="guide-step-result">
                                <span className="guide-step-tag">{copy.resultLabel}</span> {step.result}
                              </p>
                            )}
                            {step.shortcut && (
                              <p className="guide-step-result">
                                <span className="guide-step-tag">{copy.shortcutLabel}</span>{' '}
                                <kbd>{step.shortcut}</kbd>
                              </p>
                            )}
                            {step.tip && (
                              <p className="guide-step-result">
                                <span className="guide-step-tag">{copy.tipLabel}</span> {step.tip}
                              </p>
                            )}
                            {step.warning && (
                              <p className="guide-step-result">
                                <span className="guide-step-tag">{copy.warningLabel}</span> {step.warning}
                              </p>
                            )}
                          </li>
                        ))}
                      </ol>
                    </section>
                  ))}
                </article>
              ))}
            </div>
          </section>

          {/* ── the offline QR ── */}
          <section className="guide-qr" aria-labelledby="guide-qr-heading">
            <div className="guide-qr-text">
              <h2 id="guide-qr-heading">{copy.qrTitle}</h2>
              <p className="muted">{copy.qrLead}</p>
              <a
                className="btn btn-ghost btn-sm"
                href={`${DOWNLOADS}/guide-qr.svg${cacheKey ? `?v=${cacheKey}` : ''}`}
                download="rokar-pos-client-guide-qr.svg"
              >
                {copy.qrDownload}
              </a>
            </div>
            <img
              className="guide-qr-img"
              src={`${DOWNLOADS}/guide-qr.svg${cacheKey ? `?v=${cacheKey}` : ''}`}
              alt={copy.qrAlt}
              width={180}
              height={180}
              loading="lazy"
            />
          </section>

          <p className="guide-back">
            <a className="btn btn-ghost-dark" href="/">
              {copy.backHome}
            </a>
          </p>
        </div>
      </main>
    </>
  );
}
