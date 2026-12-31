import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FileJson,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  SplitSquareVertical,
} from 'lucide-react';
import HelpButton from './HelpButton.tsx';
import { Modal, TableSkeleton } from './ui.tsx';
import { formatDateTime } from '../lib/format.ts';

interface KnowledgeSection {
  id: string;
  order: number;
  title: string;
  shortTitle: string;
  category: 'ARXITEKTURA' | 'TEXNIK' | 'TARIX' | 'NAZORAT';
  summary: string;
  verificationStatus: 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED';
  verifiedAt: string;
  sourceFiles: string[];
  tags: string[];
  contentMarkdown: string;
}

interface DiscrepancyItem {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  area: string;
  title: string;
  detail: string;
  recommendation: string;
}

interface KnowledgeSnapshot {
  version: string;
  projectName: string;
  lastUpdated: string;
  lastSyncedAt: string;
  syncStatus: 'OK' | 'DRIFT_DETECTED' | 'PARTIAL';
  sectionsCount: number;
  verifiedSectionsCount: number;
  unverifiedSections: string[];
  codeStats: {
    filesCount: number;
    totalLines: number;
    endpointsCount: number;
    dbTablesInSchema: number;
    dbTablesLive: number | null;
    dependenciesCount: number;
    devDependenciesCount: number;
    systemSettingsCount: number;
    integrationsCount: number;
    helpRegistryCount: number;
  };
  undocumentedItems: {
    files: string[];
    endpoints: string[];
    tables: string[];
  };
  discrepancies: DiscrepancyItem[];
  sections: KnowledgeSection[];
  fullMarkdownSizeBytes: number;
  copyChunksCount: number;
  dbConnected: boolean;
}

const CATEGORY_OPTIONS: Array<{ id: 'ALL' | KnowledgeSection['category']; label: string }> = [
  { id: 'ALL', label: 'Hammasi' },
  { id: 'ARXITEKTURA', label: 'Arxitektura' },
  { id: 'TEXNIK', label: 'Texnik' },
  { id: 'TARIX', label: 'Tarix' },
  { id: 'NAZORAT', label: 'Nazorat' },
];

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function triggerBlobDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Pure-React safe inline formatter (zero dangerouslySetInnerHTML)
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex, match.index)}</Fragment>);
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b-${key++}`} className="font-semibold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`c-${key++}`}
          className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[12px] text-indigo-700 dark:text-indigo-300 break-words"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`i-${key++}`} className="italic text-slate-700 dark:text-slate-300">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return parts;
}

function SafeMarkdownView({
  markdown,
  onCopyCode,
}: {
  markdown: string;
  onCopyCode: (code: string) => void;
}) {
  const blocks = useMemo(() => {
    const lines = markdown.split(/\r?\n/);
    const out: Array<
      | { type: 'h1' | 'h2' | 'h3'; text: string }
      | { type: 'p'; text: string }
      | { type: 'quote'; text: string }
      | { type: 'hr' }
      | { type: 'ul'; items: string[] }
      | { type: 'ol'; items: string[] }
      | { type: 'code'; lang: string; code: string }
      | { type: 'table'; headers: string[]; rows: string[][] }
    > = [];

    let i = 0;
    while (i < lines.length) {
      const line = lines[i] ?? '';
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Code fence
      if (trimmed.startsWith('```')) {
        const lang = trimmed.slice(3).trim();
        const buf: string[] = [];
        i += 1;
        while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
          buf.push(lines[i] ?? '');
          i += 1;
        }
        i += 1;
        out.push({ type: 'code', lang, code: buf.join('\n') });
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(trimmed)) {
        out.push({ type: 'hr' });
        i += 1;
        continue;
      }

      // Headings
      if (trimmed.startsWith('### ')) {
        out.push({ type: 'h3', text: trimmed.slice(4) });
        i += 1;
        continue;
      }
      if (trimmed.startsWith('## ')) {
        out.push({ type: 'h2', text: trimmed.slice(3) });
        i += 1;
        continue;
      }
      if (trimmed.startsWith('# ')) {
        out.push({ type: 'h1', text: trimmed.slice(2) });
        i += 1;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('> ')) {
        const qLines: string[] = [];
        while (i < lines.length && (lines[i] ?? '').trim().startsWith('> ')) {
          qLines.push((lines[i] ?? '').trim().slice(2));
          i += 1;
        }
        out.push({ type: 'quote', text: qLines.join(' ') });
        continue;
      }

      // Markdown table
      if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|/.test((lines[i + 1] ?? '').trim())) {
        const splitRow = (rowLine: string) =>
          rowLine
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());
        const headers = splitRow(trimmed);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
          rows.push(splitRow(lines[i] ?? ''));
          i += 1;
        }
        out.push({ type: 'table', headers, rows });
        continue;
      }

      // Unordered list
      if (/^[-*]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
          items.push((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''));
          i += 1;
        }
        out.push({ type: 'ul', items });
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
          items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        out.push({ type: 'ol', items });
        continue;
      }

      // Paragraph
      const pLines: string[] = [trimmed];
      i += 1;
      while (
        i < lines.length &&
        (lines[i] ?? '').trim() !== '' &&
        !(lines[i] ?? '').trim().startsWith('#') &&
        !(lines[i] ?? '').trim().startsWith('|') &&
        !(lines[i] ?? '').trim().startsWith('```') &&
        !(lines[i] ?? '').trim().startsWith('> ') &&
        !/^[-*]\s+/.test((lines[i] ?? '').trim()) &&
        !/^\d+\.\s+/.test((lines[i] ?? '').trim())
      ) {
        pLines.push((lines[i] ?? '').trim());
        i += 1;
      }
      out.push({ type: 'p', text: pLines.join(' ') });
    }
    return out;
  }, [markdown]);

  return (
    <div className="space-y-4 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'h1':
            return (
              <h2 key={idx} className="font-display text-xl font-bold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-2.5">
                {renderInline(block.text)}
              </h2>
            );
          case 'h2':
            return (
              <h3 key={idx} className="font-display text-base font-bold text-slate-900 dark:text-white pt-2">
                {renderInline(block.text)}
              </h3>
            );
          case 'h3':
            return (
              <h4 key={idx} className="font-display text-sm font-semibold text-indigo-700 dark:text-indigo-300 pt-1">
                {renderInline(block.text)}
              </h4>
            );
          case 'hr':
            return <hr key={idx} className="border-slate-200 dark:border-slate-800" />;
          case 'quote':
            return (
              <div
                key={idx}
                className="border-l-2 border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30 px-4 py-2.5 rounded-r-lg text-xs text-slate-700 dark:text-slate-300"
              >
                {renderInline(block.text)}
              </div>
            );
          case 'p':
            return <p key={idx}>{renderInline(block.text)}</p>;
          case 'ul':
            return (
              <ul key={idx} className="list-disc pl-5 space-y-1.5">
                {block.items.map((it, j) => (
                  <li key={j}>{renderInline(it)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={idx} className="list-decimal pl-5 space-y-1.5">
                {block.items.map((it, j) => (
                  <li key={j}>{renderInline(it)}</li>
                ))}
              </ol>
            );
          case 'code':
            return (
              <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 text-[11px] font-mono text-slate-400">
                  <span>{block.lang || 'text'}</span>
                  <button
                    type="button"
                    onClick={() => onCopyCode(block.code)}
                    className="inline-flex items-center gap-1 hover:text-white transition-colors"
                  >
                    <Copy className="h-3 w-3" /> Nusxalash
                  </button>
                </div>
                <pre className="p-3.5 overflow-x-auto text-xs font-mono text-slate-200 leading-relaxed">
                  {block.code}
                </pre>
              </div>
            );
          case 'table':
            return (
              <div key={idx} className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-950/50">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      {block.headers.map((h, hi) => (
                        <th key={hi} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {block.rows.map((row, ri) => (
                      <tr key={ri} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 align-top">
                        {row.map((cell, ci) => (
                          <td key={ci} className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

export default function ProjectKnowledgeCenter({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | null>(null);
  const [fullMarkdown, setFullMarkdown] = useState('');
  const [copyChunks, setCopyChunks] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string>('loyiha-haqida');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'ALL' | KnowledgeSection['category']>('ALL');
  const [showAuditPanel, setShowAuditPanel] = useState(false);
  const [chunksModalOpen, setChunksModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await authFetch(
        isRefresh ? '/api/v1/super-admin/knowledge/refresh' : '/api/v1/super-admin/knowledge',
        isRefresh ? { method: 'POST' } : undefined,
      );
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        toast(d.error || 'Loyiha xotirasini yuklab bo‘lmadi.', 'error');
        return;
      }
      const d = (await res.json()) as {
        snapshot: KnowledgeSnapshot;
        fullMarkdown: string;
        copyChunks: string[];
      };
      setSnapshot(d.snapshot);
      setFullMarkdown(d.fullMarkdown);
      setCopyChunks(d.copyChunks || []);
      if (isRefresh) {
        toast('Hujjatlar real kod bazasi bilan qayta sinxronizatsiya qilindi.', 'success');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [authFetch, toast]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleCopyAll = async () => {
    if (!fullMarkdown) return;
    const ok = await copyTextReliable(fullMarkdown);
    if (ok) {
      markCopied('all');
      toast(
        `Barcha ${snapshot?.sectionsCount ?? 16} ta bo‘lim nusxalandi (${(fullMarkdown.length / 1024).toFixed(1)} KB).`,
        'success',
      );
    } else {
      toast('Brauzer to‘liq hajmni clipboardga ruxsat bermadi — bo‘laklab nusxalash oynasi ochildi.', 'info');
      setChunksModalOpen(true);
    }
  };

  const handleCopySection = async () => {
    if (!activeSection) return;
    const ok = await copyTextReliable(activeSection.contentMarkdown);
    if (ok) {
      markCopied('section');
      toast(`"${activeSection.shortTitle}" bo‘limi nusxalandi.`, 'success');
    } else {
      toast('Bo‘limni nusxalab bo‘lmadi.', 'error');
    }
  };

  const handleCopyChunk = async (idx: number, content: string) => {
    const ok = await copyTextReliable(content);
    if (ok) {
      markCopied(`chunk-${idx}`);
      toast(`${idx + 1}-qism nusxalandi (${(content.length / 1024).toFixed(1)} KB).`, 'success');
    } else {
      toast('Qismni nusxalab bo‘lmadi.', 'error');
    }
  };

  const handleDownloadMarkdown = async () => {
    const res = await authFetch('/api/v1/super-admin/knowledge/export/markdown');
    if (res.ok) {
      const text = await res.text();
      triggerBlobDownload(
        text,
        `efootball-market-saas-knowledge-${snapshot?.version || 'latest'}.md`,
        'text/markdown;charset=utf-8',
      );
      toast('Markdown fayl yuklab olindi.', 'success');
    } else {
      toast('Markdown eksportda xatolik yuz berdi.', 'error');
    }
  };

  const handleDownloadJson = async () => {
    const res = await authFetch('/api/v1/super-admin/knowledge/export/json');
    if (res.ok) {
      const text = await res.text();
      triggerBlobDownload(
        text,
        `efootball-market-saas-knowledge-${snapshot?.version || 'latest'}.json`,
        'application/json;charset=utf-8',
      );
      toast('JSON fayl yuklab olindi.', 'success');
    } else {
      toast('JSON eksportda xatolik yuz berdi.', 'error');
    }
  };

  const filteredSections = useMemo(() => {
    if (!snapshot) return [];
    const q = search.trim().toLowerCase();
    return snapshot.sections.filter((s) => {
      if (category !== 'ALL' && s.category !== category) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.contentMarkdown.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q)) ||
        s.sourceFiles.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [snapshot, search, category]);

  const activeSection = useMemo(() => {
    if (!snapshot) return null;
    return (
      filteredSections.find((s) => s.id === selectedId) ||
      snapshot.sections.find((s) => s.id === selectedId) ||
      filteredSections[0] ||
      snapshot.sections[0] ||
      null
    );
  }, [snapshot, filteredSections, selectedId]);

  if (loading && !snapshot) return <TableSkeleton rows={8} />;
  if (!snapshot) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-6 text-sm text-rose-700 dark:text-rose-300">
        Project Knowledge Center ma’lumotlarini yuklab bo‘lmadi.
      </div>
    );
  }

  const totalUndocumented =
    snapshot.undocumentedItems.files.length +
    snapshot.undocumentedItems.endpoints.length +
    snapshot.undocumentedItems.tables.length;

  return (
    <div className="space-y-6">
      {/* Top Header + Action Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 lg:p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shrink-0">
                <BookOpen className="h-4 w-4" />
              </div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Loyiha xotirasi — Project Knowledge Center
              </h2>
              <HelpButton
                page="Loyiha xotirasi"
                section="Kirish"
                elementType="PAGE"
                field="Project Knowledge Center"
                fieldKey="sa_kc_header"
                description="Faqat Super Admin uchun yopiq texnik xotira: loyihaning barcha 16 hujjat bo‘limi real kod va PostgreSQL bazasidan skanerlanib yig‘iladi. Maxfiy kalit qiymatlari hech qachon eksport qilinmaydi."
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Versiya <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{snapshot.version}</span>
              {' · '}Oxirgi yangilanish:{' '}
              <span className="font-mono tabular-nums">{snapshot.lastUpdated}</span>
              {' · '}Oxirgi sinxron:{' '}
              <span className="font-mono tabular-nums">{formatDateTime(snapshot.lastSyncedAt)}</span>
              {' · '}Holat:{' '}
              <span
                className={`font-semibold ${
                  snapshot.syncStatus === 'OK'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : snapshot.syncStatus === 'PARTIAL'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {snapshot.syncStatus === 'OK'
                  ? 'Sinxron'
                  : snapshot.syncStatus === 'PARTIAL'
                    ? 'Qisman (DB uzilgan)'
                    : 'Nomuvofiqlik / tekshiruv kerak'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={handleCopyAll}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 whitespace-nowrap"
              >
                {copiedKey === 'all' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                BARCHASINI NUSXA OLISH
              </button>
              <HelpButton
                page="Loyiha xotirasi"
                section="Amallar"
                elementType="BUTTON"
                field="BARCHASINI NUSXA OLISH"
                fieldKey="sa_kc_copy_all"
                description="Barcha 16 ta hujjat bo‘limini bitta to‘liq Markdown matniga birlashtirib clipboardga nusxalaydi (boshqa AI yoki dasturchiga yuborish uchun)."
              />
            </div>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={handleCopySection}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {copiedKey === 'section' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                Ushbu bo‘limni nusxalash
              </button>
              <HelpButton
                page="Loyiha xotirasi"
                section="Amallar"
                elementType="BUTTON"
                field="Ushbu bo‘limni nusxalash"
                fieldKey="sa_kc_copy_section"
                description="Faqat hozir ochilgan bo‘limning Markdown matnini nusxalaydi."
              />
            </div>

            <button
              type="button"
              onClick={() => setChunksModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <SplitSquareVertical className="h-3.5 w-3.5" />
              Bo‘laklab ({copyChunks.length})
            </button>

            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Markdown
            </button>

            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FileJson className="h-3.5 w-3.5" />
              JSON
            </button>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void load(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap"
              >
                {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Hujjatlarni yangilash
              </button>
              <HelpButton
                page="Loyiha xotirasi"
                section="Amallar"
                elementType="BUTTON"
                field="Hujjatlarni yangilash"
                fieldKey="sa_kc_refresh"
                description="Kod bazasi fayllari, Express API endpointlari va PostgreSQL jadvallarini qayta skanerlab, yangi nomuvofiqliklarni aniqlaydi va tizim logiga yozadi."
              />
            </div>
          </div>
        </div>

        {/* Quality & Live Scan Summary Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>Hujjat bo‘limlari</span>
              <Layers className="h-3.5 w-3.5 text-indigo-500" />
            </div>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {snapshot.verifiedSectionsCount} / {snapshot.sectionsCount}
            </p>
            <p className="text-[11px] text-slate-500">
              {(snapshot.fullMarkdownSizeBytes / 1024).toFixed(1)} KB to‘liq matn
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>Skanerlangan kod</span>
              <FileCode2 className="h-3.5 w-3.5 text-emerald-500" />
            </div>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {snapshot.codeStats.filesCount} fayl
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              {snapshot.codeStats.totalLines.toLocaleString('en-US')} qator · {snapshot.codeStats.dependenciesCount} pkg
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>API va Database</span>
              <ShieldCheck className="h-3.5 w-3.5 text-sky-500" />
            </div>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {snapshot.codeStats.endpointsCount} / {snapshot.codeStats.dbTablesInSchema}
            </p>
            <p className="text-[11px] text-slate-500">
              endpoint · jadval ({snapshot.codeStats.dbTablesLive ?? '—'} jonli)
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>Nazorat va farqlar</span>
              <AlertTriangle className={`h-3.5 w-3.5 ${totalUndocumented > 0 ? 'text-rose-500' : 'text-amber-500'}`} />
            </div>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {snapshot.discrepancies.length} / {totalUndocumented}
            </p>
            <p className="text-[11px] text-slate-500">
              eslatma · hujjatlashtirilmagan
            </p>
          </div>
        </div>

        {/* Collapsible Discrepancies & Drift Inspector */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5">
            <button
              type="button"
              onClick={() => setShowAuditPanel((v) => !v)}
              className="flex-1 flex items-center gap-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span>
                Kod va hujjatlar nazorati: {snapshot.discrepancies.length} ta muhim eslatma, {totalUndocumented} ta hujjatlashtirilmagan qism
              </span>
              {showAuditPanel ? <ChevronUp className="h-4 w-4 ml-auto" /> : <ChevronDown className="h-4 w-4 ml-auto" />}
            </button>
            <HelpButton
              page="Loyiha xotirasi"
              section="Nazorat paneli"
              elementType="SECTION"
              field="Kod va hujjatlar nazorati"
              fieldKey="sa_kc_audit"
              description="Haqiqiy kod bazasi va PostgreSQL jadvallari bilan hujjatlar o‘rtasidagi topilgan farqlar, sozlanmagan integratsiyalar va legacy jadvallar ro‘yxati."
            />
          </div>
          {showAuditPanel && (
            <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
              {snapshot.discrepancies.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-lg border p-3 text-xs space-y-1 ${
                    d.severity === 'HIGH'
                      ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/20'
                      : d.severity === 'MEDIUM'
                        ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900 dark:text-white">
                    <span
                      className={`font-mono text-[10px] ${
                        d.severity === 'HIGH'
                          ? 'text-rose-700 dark:text-rose-400'
                          : d.severity === 'MEDIUM'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-sky-700 dark:text-sky-400'
                      }`}
                    >
                      [{d.severity}]
                    </span>
                    <span>{d.area}</span>
                    <span>·</span>
                    <span>{d.title}</span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300">{d.detail}</p>
                  <p className="text-slate-500 dark:text-slate-400">
                    <strong className="font-medium text-slate-700 dark:text-slate-200">Tavsiya:</strong> {d.recommendation}
                  </p>
                </div>
              ))}
              {totalUndocumented > 0 && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs space-y-1">
                  <p className="font-semibold text-rose-700 dark:text-rose-300">Hujjatlashtirilmagan elementlar:</p>
                  {snapshot.undocumentedItems.files.length > 0 && (
                    <p className="font-mono text-[11px]">Fayllar: {snapshot.undocumentedItems.files.join(', ')}</p>
                  )}
                  {snapshot.undocumentedItems.endpoints.length > 0 && (
                    <p className="font-mono text-[11px]">Endpointlar: {snapshot.undocumentedItems.endpoints.join(', ')}</p>
                  )}
                  {snapshot.undocumentedItems.tables.length > 0 && (
                    <p className="font-mono text-[11px]">Jadvallar: {snapshot.undocumentedItems.tables.join(', ')}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Split View: 16 Sections Sidebar + Safe Markdown Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:sticky lg:top-20">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Bo‘lim, API yoki fayl qidirish..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
              <HelpButton
                page="Loyiha xotirasi"
                section="Qidiruv"
                elementType="INPUT"
                field="Hujjatlardan qidirish"
                fieldKey="sa_kc_search"
                description="16 ta bo‘lim sarlavhasi, matni, API endpoint, jadval va fayl nomlari bo‘yicha tezkor qidiruv."
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCategory(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    category === opt.id
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <nav className="max-h-[60vh] lg:max-h-[calc(100vh-15rem)] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {filteredSections.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">Qidiruv bo‘yicha bo‘lim topilmadi.</p>
            ) : (
              filteredSections.map((section) => {
                const isActive = activeSection?.id === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => setSelectedId(section.id)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-start gap-2.5 ${
                      isActive
                        ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 border-l-2 border-indigo-600'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="font-mono text-[11px] tabular-nums text-slate-400 mt-0.5 w-5 shrink-0">
                      {String(section.order).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={`text-xs truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>
                        {section.shortTitle}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                        {section.summary}
                      </p>
                    </div>
                    {section.verificationStatus === 'VERIFIED' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <Info className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })
            )}
          </nav>
        </aside>

        {/* Active Section Reader */}
        <section className="lg:col-span-8 xl:col-span-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-w-0">
          {activeSection ? (
            <>
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                    <span>{activeSection.category}</span>
                    <span>·</span>
                    <span
                      className={
                        activeSection.verificationStatus === 'VERIFIED'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-400 font-semibold'
                      }
                    >
                      {activeSection.verificationStatus === 'VERIFIED'
                        ? 'Real kod bilan tekshirilgan'
                        : 'Qisman / tekshiruv talab'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{activeSection.summary}</p>
                </div>
                <button
                  type="button"
                  onClick={handleCopySection}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  {copiedKey === 'section' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  Nusxalash
                </button>
              </div>

              <div className="p-6 lg:p-7 overflow-x-hidden">
                <SafeMarkdownView
                  markdown={activeSection.contentMarkdown}
                  onCopyCode={async (code) => {
                    const ok = await copyTextReliable(code);
                    toast(ok ? 'Kod bloki nusxalandi.' : 'Nusxalab bo‘lmadi.', ok ? 'success' : 'error');
                  }}
                />
              </div>

              <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Manba fayllar:</span>
                  {activeSection.sourceFiles.map((f) => (
                    <code key={f} className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px]">
                      {f}
                    </code>
                  ))}
                </div>
                <span className="font-mono tabular-nums">
                  Tekshirildi: {formatDateTime(activeSection.verifiedAt)}
                </span>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Chunked Copy Modal (prevents silent truncation on large clipboard limits) */}
      <Modal
        open={chunksModalOpen}
        title="Bo‘laklab nusxalash (to‘liq hajm, yo‘qotishlarsiz)"
        onClose={() => setChunksModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300">
          <p>
            Jami hajm: <span className="font-mono font-semibold">{(fullMarkdown.length / 1024).toFixed(1)} KB</span> — hech qanday bo‘lim tushib qolmasligi uchun matn{' '}
            <span className="font-mono font-semibold">{copyChunks.length}</span> ta xavfsiz qismga bo‘lindi. Har birini ketma-ket nusxalab boshqa AI ga yuborishingiz mumkin.
          </p>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {copyChunks.map((chunk, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white">{idx + 1}-qism</p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {(chunk.length / 1024).toFixed(1)} KB · {chunk.length.toLocaleString('en-US')} belgi
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyChunk(idx, chunk)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 shrink-0"
                >
                  {copiedKey === `chunk-${idx}` ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  Nusxalash
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" /> .md fayl sifatida yuklab olish
            </button>
            <button
              type="button"
              onClick={() => setChunksModalOpen(false)}
              className="rounded-lg bg-slate-900 dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-white"
            >
              Yopish
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
