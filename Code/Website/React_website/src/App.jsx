import React, { useState, useEffect, useRef, useMemo } from 'react';
import { NavLink, Route, Routes, Navigate } from 'react-router-dom';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { api, setSessionLostHandler } from './api';
import { SignInScreen, ForcedPasswordChange, ChangePasswordForm } from './Auth';
import AdminPanel from './AdminPanel';
import './App.css';

function ToolPage({ title, subtitle, children }) {
  return (
    <section className="page-content">
      <h1>{title}</h1>
      <p>{subtitle}</p>
      <div style={{ marginTop: '1rem' }}>{children}</div>
    </section>
  );
}

// In-app replacements for window.confirm / window.prompt. Browsers offer a
// "prevent this page from creating additional dialogs" checkbox; once ticked,
// confirm() silently returns false and every delete/rename stops working.
function DialogModal({ dialog, onClose }) {
  const [value, setValue] = useState(dialog.initial ?? '');
  const isPrompt = dialog.kind === 'prompt';
  const submit = () => onClose(isPrompt ? value : true);
  const cancel = () => onClose(isPrompt ? null : false);
  const okRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') cancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!isPrompt) okRef.current?.focus(); }, [isPrompt]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={dialog.title} onClick={cancel}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h2>{dialog.title}</h2>
        {dialog.message && <p style={{ whiteSpace: 'pre-line' }}>{dialog.message}</p>}
        {isPrompt && (
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) submit(); }}
            style={{ width: '100%', boxSizing: 'border-box' }}
          />
        )}
        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
          <button type="button" className="annotate-item-delete" onClick={cancel}>Cancel</button>
          <button
            ref={okRef}
            type="button"
            className="run-search"
            disabled={isPrompt && !value.trim()}
            onClick={submit}
            style={dialog.danger ? { background: '#981e32', borderColor: '#981e32' } : undefined}
          >
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// const { confirm, prompt, dialogElement } = useDialog();   render {dialogElement} somewhere in the component.
//   await confirm('Delete this?')            -> true / false
//   await prompt('Rename corpus', 'Old')     -> new text, or null if cancelled
function useDialog() {
  const [dialog, setDialog] = useState(null);
  const resolverRef = useRef(null);
  const open = (config) => new Promise(resolve => { resolverRef.current = resolve; setDialog(config); });
  const close = (result) => {
    resolverRef.current?.(result);
    resolverRef.current = null;
    setDialog(null);
  };
  const confirm = (message, { title = 'Are you sure?', confirmLabel = 'Delete', danger = true } = {}) =>
    open({ kind: 'confirm', title, message, confirmLabel, danger }).then(r => r === true);
  const prompt = (title, initial = '') =>
    open({ kind: 'prompt', title, initial, confirmLabel: 'Save' }).then(r => (typeof r === 'string' ? r : null));
  return { confirm, prompt, dialogElement: dialog ? <DialogModal dialog={dialog} onClose={close} /> : null };
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMMON_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'from', 'as', 'is', 'was', 'are', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can',
  'it', 'its', 'this', 'that', 'these', 'those', 'i', 'you', 'he', 'she', 'we', 'they',
  'what', 'which', 'who', 'when', 'where', 'why', 'how', 'all', 'each', 'every', 'both',
  'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same',
  'so', 'than', 'too', 'very', 'just', 'if', 'before', 'after', 'above', 'below', 'up', 'down'
]);

function generateWordFrequency(text) {
  if (!text) return [];
  const words = text.toLowerCase().match(/\b\w+\b/g) || [];
  const frequency = {};
  words.forEach(word => {
    if (word.length > 2 && !COMMON_STOPWORDS.has(word)) {
      frequency[word] = (frequency[word] || 0) + 1;
    }
  });
  return Object.entries(frequency)
    .map(([text, value]) => ({ text, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 100);
}

function combineSelectedFiles(uploadedFiles, selectedFileIds) {
  if (!uploadedFiles || uploadedFiles.length === 0) return '';
  const selected = uploadedFiles.filter(f => selectedFileIds.includes(f.id));
  if (selected.length === 0) return '';
  if (selected.length === 1) return selected[0].content;
  return selected.map(f => `--- File: ${f.name} ---\n\n${f.content}`).join('\n\n');
}

// Where each selected file's content starts/ends inside combineSelectedFiles' output,
// so offsets in the combined text can be converted to offsets within one file.
function getFileSpans(uploadedFiles, selectedFileIds) {
  const selected = (uploadedFiles || []).filter(f => selectedFileIds.includes(f.id));
  if (selected.length === 1) {
    return [{ fileId: selected[0].id, start: 0, end: selected[0].content.length }];
  }
  const spans = [];
  let offset = 0;
  selected.forEach((f, i) => {
    if (i > 0) offset += '\n\n'.length;
    offset += `--- File: ${f.name} ---\n\n`.length;
    spans.push({ fileId: f.id, start: offset, end: offset + f.content.length });
    offset += f.content.length;
  });
  return spans;
}

// File picker shared by the tools. onChange receives the new array of selected ids.
// With `single`, clicking a file opens just that one (used by Annotate).
// "All" / "None" apply to the files currently shown by the filter.
function FileSidebar({ uploadedFiles, selectedFileIds, onChange, single = false }) {
  const [filter, setFilter] = useState('');
  const files = uploadedFiles || [];
  const needle = filter.trim().toLowerCase();
  const shown = needle ? files.filter(f => f.name.toLowerCase().includes(needle)) : files;
  const shownIds = shown.map(f => f.id);

  const toggle = (fileId) => onChange(
    selectedFileIds.includes(fileId)
      ? selectedFileIds.filter(id => id !== fileId)
      : [...selectedFileIds, fileId]
  );
  const selectShown = () => onChange([...selectedFileIds, ...shownIds.filter(id => !selectedFileIds.includes(id))]);
  const clearShown = () => onChange(selectedFileIds.filter(id => !shownIds.includes(id)));

  return (
    <aside className="file-list-sidebar">
      <h3>{single ? 'Documents' : 'Files'}</h3>
      {files.length === 0 ? (
        <p className="no-files">No files loaded.</p>
      ) : (
        <>
          <input
            type="search"
            className="file-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name"
            aria-label="Filter files by name"
          />
          {!single && (
            <div className="file-list-actions">
              <span>{selectedFileIds.length} of {files.length} selected</span>
              <span>
                <button type="button" onClick={selectShown}>All</button>
                <button type="button" onClick={clearShown}>None</button>
              </span>
            </div>
          )}
          <ul className="file-list">
            {shown.map(file => (
              <li key={file.id}>
                {single ? (
                  <button
                    type="button"
                    className={`file-item file-open${selectedFileIds.includes(file.id) ? ' active' : ''}`}
                    aria-pressed={selectedFileIds.includes(file.id)}
                    onClick={() => onChange([file.id])}
                  >
                    <span className="file-name" title={file.name}>{file.name}</span>
                  </button>
                ) : (
                  <label className="file-item">
                    <input
                      type="checkbox"
                      checked={selectedFileIds.includes(file.id)}
                      onChange={() => toggle(file.id)}
                    />
                    <span className="file-name" title={file.name}>{file.name}</span>
                  </label>
                )}
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="no-files">No files match "{filter}".</p>}
        </>
      )}
    </aside>
  );
}

// KWIC (Keyword in Context) concordance tool, modeled after AntConc's Concordance view.
const KWIC_MAX_CONTEXT = 20;       // upper bound for the "Context words" input
const KWIC_CONTEXT_CHARS = 400;    // characters scanned on each side of a hit (enough for 20 words)
const KWIC_EXPANDED_CHARS = 600;   // characters shown on each side when a row is expanded
const KWIC_MAX_HITS = 50000;       // stop collecting after this many hits
const KWIC_PAGE_SIZE = 500;        // rows rendered at a time

// Survives navigating away from the page and back (but not a reload).
const kwicCache = {};

function usePersistentState(key, initial) {
  const [value, setValue] = useState(() => (key in kwicCache ? kwicCache[key] : initial));
  useEffect(() => { kwicCache[key] = value; }, [key, value]);
  return [value, setValue];
}

// Lowercase and strip surrounding punctuation so "man," and "man" sort together.
function normalizeWord(word) {
  return (word || '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function findKwicHits(files, regexp) {
  const hits = [];
  let truncated = false;
  files.forEach((file, fileIndex) => {
    const text = file.content || '';
    regexp.lastIndex = 0;
    let match;
    while ((match = regexp.exec(text)) !== null) {
      if (hits.length >= KWIC_MAX_HITS) { truncated = true; break; }
      const start = match.index;
      const end = start + match[0].length;
      const leftFrom = Math.max(0, start - KWIC_CONTEXT_CHARS);
      const rightTo = Math.min(text.length, end + KWIC_CONTEXT_CHARS);
      const leftWords = text.slice(leftFrom, start).split(/\s+/).filter(Boolean);
      const rightWords = text.slice(end, rightTo).split(/\s+/).filter(Boolean);
      // The window edges may cut a word in half; drop those partial words.
      if (leftFrom > 0 && leftWords.length > KWIC_MAX_CONTEXT) leftWords.shift();
      if (rightTo < text.length && rightWords.length > KWIC_MAX_CONTEXT) rightWords.pop();
      hits.push({
        id: hits.length,
        fileId: file.id,
        fileName: file.name,
        fileIndex,
        start,
        end,
        keyword: match[0],
        leftWords: leftWords.slice(-KWIC_MAX_CONTEXT),
        rightWords: rightWords.slice(0, KWIC_MAX_CONTEXT),
      });
      if (match[0].length === 0) regexp.lastIndex += 1;
    }
  });
  return { hits, truncated };
}

// One shared collator is much faster than calling localeCompare per comparison.
const kwicCollator = new Intl.Collator();

function csvCell(value) {
  let s = String(value ?? '');
  // Neutralize spreadsheet formula injection: Excel/Sheets execute cells starting with these.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function KeywordContextTool({ uploadedFiles }) {
  const [filesRef, setFilesRef] = usePersistentState('filesRef', null);
  const [selectedFileIds, setSelectedFileIds] = usePersistentState('selectedFileIds', []);
  const [query, setQuery] = usePersistentState('query', '');
  const [isRegex, setIsRegex] = usePersistentState('isRegex', false);
  const [caseSensitive, setCaseSensitive] = usePersistentState('caseSensitive', false);
  const [wholeWord, setWholeWord] = usePersistentState('wholeWord', false);
  const [contextInput, setContextInput] = usePersistentState('contextInput', '5');
  const [results, setResults] = usePersistentState('results', []);
  const [message, setMessage] = usePersistentState('message', null); // { kind: 'error' | 'info', text }
  const [sortBy, setSortBy] = usePersistentState('sortBy', 'position');
  const [sortDir, setSortDir] = usePersistentState('sortDir', 'asc');
  const [hasSearched, setHasSearched] = usePersistentState('hasSearched', false);
  const [visibleCount, setVisibleCount] = useState(KWIC_PAGE_SIZE);
  const [expandedId, setExpandedId] = useState(null);

  // Reset only when the loaded files actually change, not on every visit to the page.
  useEffect(() => {
    if (filesRef === uploadedFiles) return;
    setFilesRef(uploadedFiles);
    setSelectedFileIds((uploadedFiles || []).map(f => f.id));
    setResults([]);
    setMessage(null);
    setHasSearched(false);
  }, [uploadedFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  const contextWords = Math.max(1, Math.min(KWIC_MAX_CONTEXT, Number(contextInput) || 1));
  const resultsSpanFiles = useMemo(() => new Set(results.map(r => r.fileId)).size > 1, [results]);
  const multiFile = resultsSpanFiles || selectedFileIds.length > 1;

  const clearResults = () => {
    setResults([]);
    setMessage(null);
    setExpandedId(null);
  };

  // After a search has been run, changing the file selection re-runs it.
  const changeFileSelection = (next) => {
    setSelectedFileIds(next);
    if (hasSearched) runSearch({ fileIds: next });
    else clearResults();
  };

  // Same for the match options: toggling one re-runs an existing search.
  const changeOption = (setter, key) => (e) => {
    const value = e.target.checked;
    setter(value);
    if (hasSearched) runSearch({ [key]: value });
  };

  const runSearch = (overrides = {}) => {
    const {
      fileIds = selectedFileIds,
      isRegex: useRegex = isRegex,
      caseSensitive: matchCase = caseSensitive,
      wholeWord: matchWhole = wholeWord,
    } = overrides;
    clearResults();
    setVisibleCount(KWIC_PAGE_SIZE);
    if (!query.trim()) return;
    setHasSearched(true);
    const files = (uploadedFiles || []).filter(f => fileIds.includes(f.id));
    if (files.length === 0) { setMessage({ kind: 'error', text: 'No files selected.' }); return; }
    let regexp;
    try {
      let pattern = useRegex ? query : escapeRegExp(query);
      if (matchWhole) pattern = `(?<!\\w)(?:${pattern})(?!\\w)`;
      regexp = new RegExp(pattern, matchCase ? 'gm' : 'gim');
    } catch (e) {
      setMessage({ kind: 'error', text: 'Invalid regex: ' + e.message });
      return;
    }
    const { hits, truncated } = findKwicHits(files, regexp);
    setResults(hits);
    if (hits.length === 0) setMessage({ kind: 'info', text: 'No matches found.' });
    else if (truncated) setMessage({ kind: 'info', text: `Showing the first ${KWIC_MAX_HITS.toLocaleString()} hits. Narrow your search to see the rest.` });
  };

  // Sorting is memoized so typing in the inputs doesn't re-sort tens of thousands of rows.
  // Each row's key is computed once up front instead of inside every comparison.
  const sortedResults = useMemo(() => {
    const wordAt = (words, n) =>
      normalizeWord(n > 0 ? words[n - 1] : words[words.length + n]);
    const sortKey = (item) => {
      switch (sortBy) {
        case 'file': return item.fileName.toLowerCase();
        case 'keyword': return item.keyword.toLowerCase();
        case '1L': return wordAt(item.leftWords, -1);
        case '2L': return wordAt(item.leftWords, -2);
        case '1R': return wordAt(item.rightWords, 1);
        case '2R': return wordAt(item.rightWords, 2);
        default: return null;
      }
    };
    const keyed = results.map(item => ({ item, key: sortKey(item) }));
    keyed.sort((a, b) => {
      let cmp = a.key === null ? 0 : kwicCollator.compare(a.key, b.key);
      // Ties (and "position" sort) fall back to document order.
      if (cmp === 0) cmp = a.item.fileIndex - b.item.fileIndex || a.item.start - b.item.start;
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return keyed.map(k => k.item);
  }, [results, sortBy, sortDir]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortBy(col); setSortDir('asc'); }
  };

  const sortColumns = ['position', ...(multiFile ? ['file'] : []), '2L', '1L', 'keyword', '1R', '2R'];
  const sortLabel = (col) => ({ position: '#', file: 'File', keyword: 'Keyword' }[col] || col);

  const exportCsv = () => {
    const rows = [['#', 'File', 'Left context', 'Keyword', 'Right context']];
    sortedResults.forEach((item, idx) => {
      rows.push([
        idx + 1,
        item.fileName,
        item.leftWords.slice(-contextWords).join(' '),
        item.keyword,
        item.rightWords.slice(0, contextWords).join(' '),
      ]);
    });
    const csv = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kwic-${query.replace(/[^\w-]+/g, '_').slice(0, 40) || 'results'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoking synchronously can cancel the download in some browsers; wait a tick.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const expandedContext = (item) => {
    const file = (uploadedFiles || []).find(f => f.id === item.fileId);
    const text = file?.content || '';
    const from = Math.max(0, item.start - KWIC_EXPANDED_CHARS);
    const to = Math.min(text.length, item.end + KWIC_EXPANDED_CHARS);
    return {
      before: (from > 0 ? '…' : '') + text.slice(from, item.start),
      keyword: text.slice(item.start, item.end),
      after: text.slice(item.end, to) + (to < text.length ? '…' : ''),
    };
  };

  // Summary: hits per file and distinct matched forms.
  const { perFile, formList } = useMemo(() => {
    const perFile = {};
    const forms = {};
    results.forEach(r => {
      perFile[r.fileName] = (perFile[r.fileName] || 0) + 1;
      const form = caseSensitive ? r.keyword : r.keyword.toLowerCase();
      forms[form] = (forms[form] || 0) + 1;
    });
    return { perFile, formList: Object.entries(forms).sort((a, b) => b[1] - a[1]) };
  }, [results, caseSensitive]);

  const columnCount = multiFile ? 5 : 4;
  const visibleResults = sortedResults.slice(0, visibleCount);

  return (
    <ToolPage title="Keyword in Context (KWIC)" subtitle="Concordance view — each match is centered with surrounding context. Click sort buttons to reorder, or click a row to see more of the text.">
      <div className="search-panel-with-files">
        <FileSidebar uploadedFiles={uploadedFiles} selectedFileIds={selectedFileIds} onChange={changeFileSelection} />
        <div className="search-panel">
          <div className="search-controls">
            <label>
              Search query
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                placeholder="word or regex"
              />
            </label>
            <label>
              Context words
              <input
                type="number"
                min={1}
                max={KWIC_MAX_CONTEXT}
                value={contextInput}
                onChange={(e) => setContextInput(e.target.value)}
                onBlur={() => setContextInput(String(contextWords))}
                style={{ width: '4.5rem' }}
              />
            </label>
            <label className="kwic-check">
              <input type="checkbox" checked={isRegex} onChange={changeOption(setIsRegex, 'isRegex')} />
              Use regex
            </label>
            <label className="kwic-check">
              <input type="checkbox" checked={caseSensitive} onChange={changeOption(setCaseSensitive, 'caseSensitive')} />
              Case sensitive
            </label>
            <label className="kwic-check">
              <input type="checkbox" checked={wholeWord} onChange={changeOption(setWholeWord, 'wholeWord')} />
              Whole word
            </label>
            <button className="run-search" onClick={() => runSearch()} type="button">Search</button>
          </div>

          <div className="kwic-results">
            <div className="kwic-header">
              <h3>Concordance — {results.length.toLocaleString()} hit{results.length !== 1 ? 's' : ''}</h3>
              {results.length > 0 && (
                <>
                  <div className="kwic-sort-row">
                    <span>Sort:</span>
                    {sortColumns.map(col => (
                      <button
                        key={col}
                        onClick={() => toggleSort(col)}
                        className={`kwic-sort-btn${sortBy === col ? ' active' : ''}`}
                        type="button"
                      >
                        {sortLabel(col)}
                        {sortBy === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </button>
                    ))}
                  </div>
                  <button className="kwic-sort-btn kwic-export" onClick={exportCsv} type="button">Export CSV</button>
                </>
              )}
            </div>

            {message && <div className={message.kind === 'error' ? 'error' : 'kwic-info'}>{message.text}</div>}

            {results.length > 0 && (
              <details className="kwic-summary">
                <summary>
                  {Object.keys(perFile).length} file{Object.keys(perFile).length !== 1 ? 's' : ''} · {formList.length} distinct form{formList.length !== 1 ? 's' : ''}
                </summary>
                <div className="kwic-summary-body">
                  <div>
                    <h4>Hits per file</h4>
                    <ul>
                      {Object.entries(perFile).map(([name, count]) => (
                        <li key={name}><span>{name}</span><span>{count}</span></li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4>Matched forms</h4>
                    <ul>
                      {formList.slice(0, 50).map(([form, count]) => (
                        <li key={form}><span>{form}</span><span>{count}</span></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>
            )}

            {results.length > 0 && (
              <div className="kwic-table-wrap">
                <table className="kwic-table">
                  <thead>
                    <tr>
                      <th className="kwic-num">#</th>
                      {multiFile && <th>File</th>}
                      <th className="kwic-left">Left context</th>
                      <th className="kwic-keyword">Keyword</th>
                      <th className="kwic-right">Right context</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleResults.map((item, idx) => (
                      <React.Fragment key={item.id}>
                        <tr
                          className={`kwic-row${expandedId === item.id ? ' expanded' : ''}`}
                          onClick={() => setExpandedId(id => id === item.id ? null : item.id)}
                        >
                          <td className="kwic-num">{idx + 1}</td>
                          {multiFile && <td className="kwic-file" title={item.fileName}>{item.fileName}</td>}
                          <td className="kwic-left"><span>{item.leftWords.slice(-contextWords).join(' ')}</span></td>
                          <td className="kwic-keyword">{item.keyword}</td>
                          <td className="kwic-right">{item.rightWords.slice(0, contextWords).join(' ')}</td>
                        </tr>
                        {expandedId === item.id && (() => {
                          const ctx = expandedContext(item);
                          return (
                            <tr className="kwic-expanded">
                              <td colSpan={columnCount}>
                                <div className="kwic-expanded-meta">{item.fileName} · character {item.start.toLocaleString()}</div>
                                <div className="kwic-expanded-text">
                                  {ctx.before}<mark>{ctx.keyword}</mark>{ctx.after}
                                </div>
                              </td>
                            </tr>
                          );
                        })()}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {sortedResults.length > visibleCount && (
              <button
                className="kwic-sort-btn kwic-more"
                type="button"
                onClick={() => setVisibleCount(c => c + KWIC_PAGE_SIZE)}
              >
                Show more ({(sortedResults.length - visibleCount).toLocaleString()} remaining)
              </button>
            )}
          </div>
        </div>
      </div>
    </ToolPage>
  );
}

const PALETTE = [
  { name: 'Yellow', light: '#fef9c3', medium: '#fde047', dark: '#ca8a04', darkText: '#fff' },
  { name: 'Green',  light: '#dcfce7', medium: '#86efac', dark: '#16a34a', darkText: '#fff' },
  { name: 'Blue',   light: '#dbeafe', medium: '#93c5fd', dark: '#2563eb', darkText: '#fff' },
  { name: 'Pink',   light: '#fce7f3', medium: '#f9a8d4', dark: '#db2777', darkText: '#fff' },
  { name: 'Purple', light: '#ede9fe', medium: '#c4b5fd', dark: '#7c3aed', darkText: '#fff' },
  { name: 'Orange', light: '#ffedd5', medium: '#fdba74', dark: '#ea580c', darkText: '#fff' },
  { name: 'Teal',   light: '#ccfbf1', medium: '#5eead4', dark: '#0d9488', darkText: '#fff' },
  { name: 'Red',    light: '#fee2e2', medium: '#fca5a5', dark: '#dc2626', darkText: '#fff' },
];

const PENDING_STYLE = {
  backgroundColor: '#fde68a',
  border: '2px dashed #b45309',
  color: '#1f2937',
};

// Three states: unselected (light, no border), tagActive (medium + dashed
// border - this highlight belongs to the selected tag, but isn't the
// specific location currently focused), locationActive (dark + dashed
// border  this exact highlight is the one currently selected).
function getMarkStyle(color, state) {
  if (state === 'locationActive') {
    return { backgroundColor: color.dark, color: color.darkText, border: `2px dashed ${color.light}` };
  }
  if (state === 'tagActive') {
    return { backgroundColor: color.medium, color: '#1f2937', border: `2px dashed ${color.dark}` };
  }
  return { backgroundColor: color.light, color: '#1f2937', border: '2px solid transparent' };
}

// Colors are saved in the database by palette name ("Blue").
function paletteColor(name) {
  return PALETTE.find(c => c.name === name) || PALETTE[0];
}

// Converts a saved annotation (offsets within its file) to a range in the combined text.
function toRange(annotation, span) {
  const located = annotation.start !== null;
  return {
    id: annotation.id,
    fileId: annotation.file_id,
    start: located ? span.start + annotation.start : null,
    end: located ? span.start + annotation.end : null,
    selectedText: located ? annotation.selected_text : null,
  };
}

// Groups saved annotations into tags (one per annotation group), in creation order.
function buildTags(annotations, spans) {
  const spanByFile = new Map(spans.map(s => [s.fileId, s]));
  const tagsById = new Map();
  annotations.forEach(a => {
    const span = spanByFile.get(a.file_id);
    if (!span) return;
    if (!tagsById.has(a.group_id)) {
      tagsById.set(a.group_id, { id: a.group_id, note: a.name, color: paletteColor(a.color), ranges: [] });
    }
    tagsById.get(a.group_id).ranges.push(toRange(a, span));
  });
  return [...tagsById.values()];
}

// The document last opened in Annotate, so coming back to the page reopens it.
let lastAnnotatedFileId = null;

function AnnotateTool({ uploadedFiles }) {
  const [selectedFileIds, setSelectedFileIds] = useState([]);
  const [sourceText, setSourceText] = useState('');
  const [tags, setTags] = useState([]); // [{ id: groupId, note, color, ranges: [{id: annotationId, fileId, start, end, selectedText}] }]
  const [newAnnotation, setNewAnnotation] = useState('');
  const [pendingSelection, setPendingSelection] = useState(null);
  const [activeTagId, setActiveTagId] = useState(null);
  const [activeLocationId, setActiveLocationId] = useState(null);
  const [hoverInfo, setHoverInfo] = useState(null); // { note, x, y }
  const [saving, setSaving] = useState(false);
  const { confirm, dialogElement } = useDialog();
  const [annotateError, setAnnotateError] = useState('');
  const textRef = useRef(null);
  const docPanelRef = useRef(null);
  const inputRef = useRef(null);

  // One document is open at a time: the last one opened if it still exists, else the newest.
  useEffect(() => {
    const files = uploadedFiles || [];
    const file = files.find(f => f.id === lastAnnotatedFileId) || files[0];
    const ids = file ? [file.id] : [];
    setSelectedFileIds(ids);
    setSourceText(combineSelectedFiles(files, ids));
    setPendingSelection(null);
    setActiveTagId(null);
    setActiveLocationId(null);
  }, [uploadedFiles]);

  // Load the saved annotations for whichever files are selected.
  // useEffect(() => {
  //   setTags([]);
  //   setAnnotateError('');
  //   if (selectedFileIds.length === 0) return;
  //   let cancelled = false;
  //   api.listAnnotations(selectedFileIds)
  //     .then(annotations => {
  //       if (!cancelled) setTags(buildTags(annotations, getFileSpans(uploadedFiles, selectedFileIds)));
  //     })
  //     .catch(err => {
  //       if (!cancelled) setAnnotateError(`Could not load annotations: ${err.message}`);
  //     });
  //   return () => { cancelled = true; };
  // }, [uploadedFiles, selectedFileIds]);
  useEffect(() => {
    setTags([]);
    setAnnotateError('');
    let cancelled = false;
    Promise.all([
      api.listGroups(),
      selectedFileIds.length ? api.listAnnotations(selectedFileIds) : Promise.resolve([]),
    ])
      .then(([groups, annotations]) => {
        if (cancelled) return;
        const built = buildTags(annotations, getFileSpans(uploadedFiles, selectedFileIds));
        setTags(groups.map(g => ({
          id: g.id,
          note: g.name,
          color: paletteColor(g.color),
          total: g.tag_count,
          ranges: built.find(t => t.id === g.id)?.ranges ?? [],
        })));
      })
      .catch(err => {
        if (!cancelled) setAnnotateError(`Could not load annotations: ${err.message}`);
      });
    return () => { cancelled = true; };
  }, [uploadedFiles, selectedFileIds]);

  useEffect(() => {
    if (pendingSelection) {
      inputRef.current?.focus();
    }
  }, [pendingSelection]);

  // FileSidebar in single mode passes [fileId].
  const openFile = (ids) => {
    if (ids[0] === selectedFileIds[0]) return;
    lastAnnotatedFileId = ids[0];
    setSelectedFileIds(ids);
    setSourceText(combineSelectedFiles(uploadedFiles, ids));
    setPendingSelection(null);
    setActiveTagId(null);
    setActiveLocationId(null);
  };

  const clearActiveSelection = () => {
    setActiveTagId(null);
    setActiveLocationId(null);
  };

  const handleTextMouseUp = (e) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      setPendingSelection(null);
      if (e.target === textRef.current || !e.target.closest('mark')) {
        clearActiveSelection();
      }
      return;
    }
    const range = selection.getRangeAt(0);
    const preSelectionRange = range.cloneRange();
    preSelectionRange.selectNodeContents(textRef.current);
    preSelectionRange.setEnd(range.startContainer, range.startOffset);
    const start = preSelectionRange.toString().length;
    const selectedText = selection.toString();
    if (selectedText.length > 0) {
      setPendingSelection({ start, end: start + selectedText.length, selectedText });
      clearActiveSelection();
    } else {
      setPendingSelection(null);
    }
  };

  // Saves the pending selection (or, with nothing selected, a whole-document
  // annotation on each selected file) under the tag with this name.
  // Returns the tag's id, or null if nothing was saved.
  const commitRange = async (noteText) => {
    const name = noteText.trim();
    const sameName = tags.find(t => t.note.toLowerCase() === name.toLowerCase());
    const color = sameName ? sameName.color : PALETTE[tags.length % PALETTE.length];
    const spans = getFileSpans(uploadedFiles, selectedFileIds);

    let targets;
    if (pendingSelection) {
      const span = spans.find(s => pendingSelection.start >= s.start && pendingSelection.end <= s.end);
      if (!span) {
        setAnnotateError('Select text inside a single file (not across files or file headings).');
        return null;
      }
      targets = [{
        span,
        start: pendingSelection.start - span.start,
        end: pendingSelection.end - span.start,
        selectedText: pendingSelection.selectedText,
      }];
    } else {
      targets = spans.map(span => ({ span, start: null, end: null, selectedText: '' }));
    }
    if (targets.length === 0) return null;

    setSaving(true);
    setAnnotateError('');
    try {
      const saved = await Promise.all(targets.map(({ span, ...annotation }) =>
        api.addAnnotation(span.fileId, { name, color: color.name, ...annotation })
          .then(result => ({ result, span, annotation }))
      ));
      setTags(prev => {
        let next = prev;
        saved.forEach(({ result, span, annotation }) => {
          const range = toRange({
            id: result.id, file_id: span.fileId, start: annotation.start, end: annotation.end,
            selected_text: annotation.selectedText,
          }, span);
          // next = next.some(t => t.id === result.group_id)
          //   ? next.map(t => t.id === result.group_id ? { ...t, ranges: [...t.ranges, range] } : t)
          //   : [...next, { id: result.group_id, note: result.name, color: paletteColor(result.color), ranges: [range] }];
          next = next.some(t => t.id === result.group_id)
            ? next.map(t => t.id === result.group_id
              ? { ...t, total: t.total + 1, ranges: [...t.ranges, range] } : t)
            : [...next, { id: result.group_id, note: result.name, color: paletteColor(result.color), total: 1, ranges: [range] }];
        });
        return next;
      });
      setNewAnnotation('');
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      return saved[0].result.group_id;
    } catch (err) {
      setAnnotateError(`Could not save annotation: ${err.message}`);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const addNewOrMatchingTag = () => {
    if (!newAnnotation.trim() || saving) return;
    commitRange(newAnnotation);
  };

  const addToExistingTag = async (tag) => {
    if (saving) return;
    const tagId = await commitRange(tag.note);
    if (tagId !== null) setActiveTagId(tagId);
  };

  const updateTagColor = async (tagId, color) => {
    setAnnotateError('');
    try {
      await api.setGroupColor(tagId, color.name);
      setTags(prev => prev.map(t => t.id === tagId ? { ...t, color } : t));
    } catch (err) {
      setAnnotateError(`Could not change color: ${err.message}`);
    }
  };

  const deleteRange = async (tagId, rangeId) => {
    setAnnotateError('');
    try {
      await api.deleteAnnotation(rangeId);
    } catch (err) {
      setAnnotateError(`Could not remove annotation: ${err.message}`);
      return;
    }
    setTags(prev => prev.map(t => t.id === tagId
      ? { ...t, total: t.total - 1, ranges: t.ranges.filter(r => r.id !== rangeId) }
      : t));
    if (activeLocationId === rangeId) setActiveLocationId(null);
  };

  // Removes this tag's annotations from the selected files.
  const deleteTag = async (tag) => {
    if (!(await confirm(`Delete the tag "${tag.note}" everywhere? This removes all ${tag.total} of its annotations across every file.`, { title: 'Delete tag' }))) return;
    setAnnotateError('');
    try {
      await api.deleteGroup(tag.id);
    } catch (err) {
      setAnnotateError(`Could not delete tag: ${err.message}`);
      return;
    }
    setTags(prev => prev.filter(t => t.id !== tag.id));
    if (activeTagId === tag.id) clearActiveSelection();
  };

  const jumpToLocation = (tagId, rangeId) => {
    setPendingSelection(null);
    setActiveTagId(tagId);
    setActiveLocationId(rangeId);
    // Use a data-attribute query rather than getElementById: a single range
    // can be split across multiple <mark> segments (when something else
    // overlaps it in the middle), so its id isn't guaranteed unique in the DOM.
    const el = textRef.current?.querySelector(`mark[data-range-id="${rangeId}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const cycleLocation = (direction) => {
    const tag = tags.find(t => t.id === activeTagId);
    if (!tag) return;
    const located = tag.ranges.filter(r => r.start !== null);
    if (located.length === 0) return;
    const currentIndex = located.findIndex(r => r.id === activeLocationId);
    const nextIndex = currentIndex === -1
      ? 0
      : (currentIndex + direction + located.length) % located.length;
    jumpToLocation(tag.id, located[nextIndex].id);
  };

  const toggleTagOpen = (tagId) => {
    setPendingSelection(null);
    setActiveTagId(prev => (prev === tagId ? null : tagId));
    setActiveLocationId(null);
  };

  const handleMarkClick = (e, tagId, rangeId) => {
    e.stopPropagation();
    setPendingSelection(null);
    if (activeTagId === tagId && activeLocationId === rangeId) {
      clearActiveSelection();
    } else {
      setActiveTagId(tagId);
      setActiveLocationId(rangeId);
    }
  };

  const handleMarkMouseMove = (e, note) => {
    const container = docPanelRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    setHoverInfo({
      note,
      x: e.clientX - containerRect.left + container.scrollLeft,
      y: e.clientY - containerRect.top + container.scrollTop,
    });
  };

  const handleMarkMouseLeave = () => setHoverInfo(null);

  // Splits the text into non-overlapping segments and, for any segment
  // covered by more than one range, picks exactly one "winner" to display —
  // so overlapping annotations never duplicate the underlying text.
  // Winner priority: in-progress pending selection > the specifically
  // selected location > any location of the selected tag > most recently
  // created range.
  const buildRenderSegments = () => {
    const flatRanges = tags.flatMap(t =>
      t.ranges
        .filter(r => r.start !== null)
        .map(r => ({ ...r, tagId: t.id, note: t.note, color: t.color, isPending: false }))
    );

    if (pendingSelection) {
      flatRanges.push({
        id: 'pending',
        tagId: null,
        start: pendingSelection.start,
        end: pendingSelection.end,
        note: newAnnotation.trim() || 'New annotation…',
        color: null,
        isPending: true,
      });
    }

    if (!flatRanges.length) return [{ text: sourceText, winner: null }];

    const boundarySet = new Set([0, sourceText.length]);
    flatRanges.forEach(r => { boundarySet.add(r.start); boundarySet.add(r.end); });
    const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

    const rawSegments = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const segStart = boundaries[i];
      const segEnd = boundaries[i + 1];
      if (segStart >= segEnd) continue;

      const covering = flatRanges.filter(r => r.start <= segStart && r.end >= segEnd);
      let winner = null;
      if (covering.length) {
        const scored = covering.map(r => {
          let tier;
          if (r.isPending) tier = 3;
          else if (activeLocationId !== null && r.id === activeLocationId) tier = 2;
          else if (activeTagId !== null && r.tagId === activeTagId) tier = 1;
          else tier = 0;
          return { r, tier };
        });
        scored.sort((a, b) => b.tier - a.tier || (b.r.id > a.r.id ? 1 : -1));
        winner = scored[0].r;
      }
      rawSegments.push({ text: sourceText.slice(segStart, segEnd), winner, start: segStart, end: segEnd });
    }

    // Merge adjacent segments that share the same winning range, so a
    // range that isn't interrupted by anything renders as a single <mark>.
    const merged = [];
    rawSegments.forEach(seg => {
      const last = merged[merged.length - 1];
      const segKey = seg.winner ? (seg.winner.isPending ? 'pending' : `${seg.winner.tagId}-${seg.winner.id}`) : null;
      const lastKey = last?.winner ? (last.winner.isPending ? 'pending' : `${last.winner.tagId}-${last.winner.id}`) : null;
      if (last && segKey === lastKey) {
        last.text += seg.text;
        last.end = seg.end;
      } else {
        merged.push({ ...seg });
      }
    });
    return merged;
  };

  const renderAnnotatedText = () => {
    const segments = buildRenderSegments();
    return segments.map((seg, i) => {
      if (!seg.winner) {
        return <span key={`text-${i}`}>{seg.text}</span>;
      }
      if (seg.winner.isPending) {
        return (
          <mark key={`mark-pending-${i}`} className="annotate-highlight pending" style={PENDING_STYLE}>
            {seg.text}
          </mark>
        );
      }
      const r = seg.winner;
      const isActiveTag = activeTagId === r.tagId;
      const isActiveLocation = activeLocationId === r.id;
      const state = isActiveLocation ? 'locationActive' : isActiveTag ? 'tagActive' : 'unselected';
      return (
        <mark
          key={`mark-${r.id}-${i}`}
          data-tag-id={r.tagId}
          data-range-id={r.id}
          onClick={(e) => handleMarkClick(e, r.tagId, r.id)}
          onMouseMove={(e) => handleMarkMouseMove(e, r.note)}
          onMouseLeave={handleMarkMouseLeave}
          className="annotate-highlight"
          style={getMarkStyle(r.color, state)}
        >
          {seg.text}
        </mark>
      );
    });
  };

  return (
    <ToolPage title="Annotate" subtitle="Highlight text then tag it — reuse a tag across multiple sections.">
      <div className="search-panel-with-files">
        <FileSidebar uploadedFiles={uploadedFiles} selectedFileIds={selectedFileIds} onChange={openFile} single />
        <div className="annotate-main">
          <div className="annotate-doc-panel" ref={docPanelRef} style={{ position: 'relative' }}>
            <label>{uploadedFiles?.find(f => f.id === selectedFileIds[0])?.name ?? 'Document text'}</label>
            <div
              ref={textRef}
              onMouseUp={handleTextMouseUp}
              className="annotate-text-display"
            >
              {sourceText
                ? renderAnnotatedText()
                : <span className="no-files">No document open. Choose one from the list to start annotating.</span>
              }
            </div>
            {hoverInfo && (
              <div
                className="annotate-hover-tooltip"
                style={{
                  position: 'absolute',
                  left: hoverInfo.x,
                  top: hoverInfo.y - 12,
                  transform: 'translate(-50%, -100%)',
                  pointerEvents: 'none',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  backgroundColor: '#6b1324',
                  color: 'white',
                }}
              >
                {hoverInfo.note}
              </div>
            )}
          </div>

          <div className="annotate-controls">
            <div className={`annotate-selection-status${pendingSelection ? '' : ' empty'}`}>
              {pendingSelection
                ? <>Selected: <strong>"{pendingSelection.selectedText.slice(0, 60)}{pendingSelection.selectedText.length > 60 ? '…' : ''}"</strong></>
                : <span>No text selected — annotation will apply to the whole document.</span>
              }
            </div>

            <div className="annotate-input-row">
              <input
                ref={inputRef}
                value={newAnnotation}
                onChange={(e) => setNewAnnotation(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addNewOrMatchingTag()}
                placeholder="Tag name"
              />
              <button className="run-search" type="button" onClick={addNewOrMatchingTag} disabled={saving}>
                {saving ? 'Saving...' : 'Add'}
              </button>
            </div>
            {annotateError && <div className="error">{annotateError}</div>}

            {pendingSelection && tags.length > 0 && (
              <div className="annotate-existing-tags">
                <div className="annotate-existing-tags-label">
                  Or add selection to an existing tag:
                </div>
                <div className="annotate-tag-chips">
                  {tags.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      className="annotate-tag-chip"
                      onClick={() => addToExistingTag(t)}
                      style={{ borderLeft: `4px solid ${t.color.dark}` }}
                    >
                      {t.note} ({t.ranges.length})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="annotate-list-header">
              <h3>Tags ({tags.length})</h3>
              {tags.length === 0 && <p className="annotate-selection-status empty">No annotations yet.</p>}
              <ul className="annotate-list">
                {tags.map((tag) => {
                  const isOpen = activeTagId === tag.id;
                  const locatedRanges = tag.ranges.filter(r => r.start !== null);
                  const generalRanges = tag.ranges.filter(r => r.start === null);
                  return (
                    <li
                      key={tag.id}
                      className={`annotate-list-item${isOpen ? ' active' : ''}`}
                      onClick={() => toggleTagOpen(tag.id)}
                      style={{ borderLeft: `4px solid ${tag.color.dark}` }}
                    >
                      <div className="annotate-item-note">
                        <span
                          className="annotate-color-dot"
                          style={{
                            display: 'inline-block', width: 10, height: 10, borderRadius: '50%',
                            backgroundColor: tag.color.dark, marginRight: 6,
                          }}
                        />
                        {tag.note}
                        <span className="annotate-tag-count"> — {tag.ranges.length} here · {tag.total} total</span>
                        {/* <span className="annotate-tag-count"> — {tag.ranges.length} location{tag.ranges.length !== 1 ? 's' : ''}</span> */}
                      </div>
                      <button
                        className="annotate-item-delete"
                        onClick={(e) => { e.stopPropagation(); deleteTag(tag); }}
                      >
                        Delete tag
                      </button>

                      {isOpen && (
                        <div className="annotate-tag-locations" onClick={(e) => e.stopPropagation()}>
                          <div className="annotate-color-picker">
                            <span className="annotate-color-picker-label">Color:</span>
                            {PALETTE.map(c => (
                              <button
                                key={c.name}
                                type="button"
                                title={c.name}
                                onClick={() => updateTagColor(tag.id, c)}
                                className={`annotate-color-swatch${tag.color.name === c.name ? ' selected' : ''}`}
                                style={{
                                  backgroundColor: c.dark,
                                  width: 18, height: 18, borderRadius: '50%',
                                  border: tag.color.name === c.name ? '2px solid #1f2937' : '1px solid #d1d5db',
                                  marginRight: 4, cursor: 'pointer',
                                }}
                              />
                            ))}
                          </div>

                          {locatedRanges.length > 0 && (
                            <div className="annotate-find-controls">
                              <button type="button" onClick={() => cycleLocation(-1)}>↑ Prev</button>
                              <span>
                                {locatedRanges.findIndex(r => r.id === activeLocationId) + 1 || '-'} / {locatedRanges.length}
                              </span>
                              <button type="button" onClick={() => cycleLocation(1)}>Next ↓</button>
                            </div>
                          )}
                          <ul>
                            {locatedRanges.map(r => (
                              <li
                                key={r.id}
                                className={`annotate-item-excerpt${activeLocationId === r.id ? ' current' : ''}`}
                                onClick={() => jumpToLocation(tag.id, r.id)}
                              >
                                "{r.selectedText.slice(0, 80)}{r.selectedText.length > 80 ? '…' : ''}"
                                <button
                                  className="annotate-item-delete"
                                  onClick={(e) => { e.stopPropagation(); deleteRange(tag.id, r.id); }}
                                >
                                  Remove
                                </button>
                              </li>
                            ))}
                            {generalRanges.map(r => (
                              <li key={r.id} className="annotate-item-excerpt general">
                                General annotation
                                <button
                                  className="annotate-item-delete"
                                  onClick={(e) => { e.stopPropagation(); deleteRange(tag.id, r.id); }}
                                >
                                  Remove
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
      {dialogElement}
    </ToolPage>
  );
}

// SearchTool — base component used by DataVisualizationTool via extraRender
function SearchTool({ title, subtitle, extraRender, uploadedFiles, multipleQueries = false }) {
  const [selectedFileIds, setSelectedFileIds] = useState([]);
  const [query, setQuery] = useState('');
  const [queries, setQueries] = useState([]);
  const [hiddenResultQueries, setHiddenResultQueries] = useState([]);
  const [isRegex, setIsRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    if (uploadedFiles && uploadedFiles.length > 0) {
      setSelectedFileIds(uploadedFiles.map(f => f.id));
    } else {
      setSelectedFileIds([]);
    }
    setResults([]);
    setError('');
    setHasSearched(false);
  }, [uploadedFiles]);

  const sourceText = combineSelectedFiles(uploadedFiles, selectedFileIds);

  // After a search has been run, changing the file selection re-runs it.
  const changeFileSelection = (next) => {
    setSelectedFileIds(next);
    if (hasSearched) runSearch(next);
  };

  const runSearch = (fileIds = selectedFileIds, searchQueries = multipleQueries ? queries : [query]) => {
    setError('');
    const activeQueries = searchQueries.map(item => item.trim()).filter(Boolean);
    if (activeQueries.length === 0) { setResults([]); return; }
    setHasSearched(true);
    try {
      const flags = caseSensitive ? 'g' : 'gi';
      const selectedFiles = (uploadedFiles || []).filter(file => fileIds.includes(file.id));
      const found = activeQueries.flatMap(searchQuery =>
        selectedFiles.flatMap(file => {
          const pattern = isRegex ? searchQuery : escapeRegExp(searchQuery);
          const regexp = new RegExp(pattern, flags);
          const fileText = file.content || '';
          const matches = [];
          let match;
          while ((match = regexp.exec(fileText)) !== null) {
            const start = match.index;
            const end = start + match[0].length;
            const contextStart = Math.max(0, start - 40);
            const contextEnd = Math.min(fileText.length, end + 40);
            const context = fileText.slice(contextStart, contextEnd);
            matches.push({
              query: searchQuery,
              fileId: file.id,
              fileName: file.name,
              start,
              end,
              matchText: match[0],
              context,
              contextStart,
              contextEnd,
            });
            if (match[0].length === 0) regexp.lastIndex += 1;
          }
          return matches;
        })
      ).sort((a, b) => {
        const fileCompare = (uploadedFiles || []).findIndex(file => file.id === a.fileId)
          - (uploadedFiles || []).findIndex(file => file.id === b.fileId);
        return fileCompare || a.start - b.start;
      });
      setResults(found);
      if (found.length === 0) setError('No matches found.');
    } catch (e) {
      setResults([]);
      setError('Invalid regex: ' + e.message);
    }
  };

  const addQuery = () => {
    const searchQuery = query.trim();
    if (!searchQuery) return;

    try {
      new RegExp(isRegex ? searchQuery : escapeRegExp(searchQuery));
    } catch (e) {
      setError('Invalid regex: ' + e.message);
      return;
    }

    const duplicate = queries.some(item => (
      caseSensitive ? item === searchQuery : item.toLowerCase() === searchQuery.toLowerCase()
    ));
    if (duplicate) {
      setError('This search query has already been added.');
      return;
    }

    const nextQueries = [...queries, searchQuery];
    setQueries(nextQueries);
    setQuery('');
    runSearch(selectedFileIds, nextQueries);
  };

  const removeQuery = (searchQuery) => {
    const nextQueries = queries.filter(item => item !== searchQuery);
    setQueries(nextQueries);
    setHiddenResultQueries(hidden => hidden.filter(item => item !== searchQuery));
    if (nextQueries.length > 0) {
      runSearch(selectedFileIds, nextQueries);
    } else {
      setResults([]);
      setError('');
      setHasSearched(false);
    }
  };

  const visibleResults = results.filter(result => !hiddenResultQueries.includes(result.query));

  return (
    <ToolPage title={title} subtitle={subtitle}>
      <div className="search-panel-with-files">
        <FileSidebar uploadedFiles={uploadedFiles} selectedFileIds={selectedFileIds} onChange={changeFileSelection} />
        <div className="search-panel">
          <div className="search-controls">
            <label>
              Search query
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => multipleQueries && e.key === 'Enter' && addQuery()}
                placeholder="word or regex"
              />
            </label>
            <label>
              <input type="checkbox" checked={isRegex} onChange={(e) => setIsRegex(e.target.checked)} />
              Use regex
            </label>
            <label>
              <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
              Case sensitive
            </label>
            <button
              className="run-search"
              onClick={() => multipleQueries ? addQuery() : runSearch()}
              type="button"
            >
              {multipleQueries ? 'Add query' : 'Search'}
            </button>
          </div>

          {multipleQueries && queries.length > 0 && (
            <div className="query-chip-list" aria-label="Search queries">
              {queries.map(searchQuery => (
                <button
                  key={searchQuery}
                  type="button"
                  className="query-chip"
                  aria-label={`Remove search query ${searchQuery}`}
                  onClick={() => removeQuery(searchQuery)}
                >
                  <span className="query-chip-remove-icon" aria-hidden="true">×</span>
                  {searchQuery}
                </button>
              ))}
            </div>
          )}

          {multipleQueries && queries.length > 0 && (
            <fieldset className="result-query-filters">
              <legend>Show results for</legend>
              {queries.map(searchQuery => (
                <label key={searchQuery} className="result-query-filter">
                  <input
                    type="checkbox"
                    checked={!hiddenResultQueries.includes(searchQuery)}
                    onChange={() => setHiddenResultQueries(hidden =>
                      hidden.includes(searchQuery)
                        ? hidden.filter(item => item !== searchQuery)
                        : [...hidden, searchQuery]
                    )}
                  />
                  <span>{searchQuery}</span>
                </label>
              ))}
            </fieldset>
          )}

          <div className="search-results">
            <h3>
              Results ({visibleResults.length}
              {visibleResults.length !== results.length ? ` of ${results.length}` : ''})
            </h3>
            {error && <div className="error">{error}</div>}
            <ul>
              {visibleResults.map((item, idx) => {
                const label = item.matchText || '';
                const re = new RegExp(escapeRegExp(label), caseSensitive ? 'g' : 'gi');
                const parts = item.context.split(re);
                const matches = item.context.match(re) || [];
                return (
                  <li key={`${item.start}-${idx}`}>
                    <span className="result-meta">
                      {multipleQueries && <>query "{item.query}" — </>}
                      pos {item.start}-{item.end}: "{item.matchText}"
                    </span>
                    <p>
                      {parts.flatMap((part, partIndex) => (
                        partIndex < matches.length
                          ? [<span key={`n-${partIndex}`}>{part}</span>, <strong key={`m-${partIndex}`}>{matches[partIndex]}</strong>]
                          : [<span key={`n-${partIndex}`}>{part}</span>]
                      ))}
                    </p>
                  </li>
                );
              })}
            </ul>
            {results.length > 0 && visibleResults.length === 0 && (
              <p>No results match the selected queries.</p>
            )}
          </div>

          {extraRender && extraRender({
            sourceText,
            query: multipleQueries ? queries.join(', ') : query,
            queries: multipleQueries ? queries : [query],
            isRegex,
            caseSensitive,
            selectedFiles: (uploadedFiles || []).filter(file => selectedFileIds.includes(file.id)),
            results,
            setResults,
            setError
          })}
        </div>
      </div>
    </ToolPage>
  );
}

function DataVisualizationTool({ uploadedFiles }) {
  const [chartType, setChartType] = useState('bar');

  const renderVisualization = (chartType, results, queries, sourceText, selectedFiles) => {
    if (!results || results.length === 0) {
      return (
        <div style={{ padding: '2rem', textAlign: 'center', color: '#666' }}>
          <p>No results to visualize. Perform a search first.</p>
        </div>
      );
    }

    if (chartType === 'bar') {
      const barData = queries.length > 1
        ? queries.map(searchQuery => ({
          name: searchQuery,
          count: results.filter(result => result.query === searchQuery).length
        }))
        : [{ name: queries[0] || 'Search Term', count: results.length }];
      return (
        <div style={{ width: '100%', height: 300 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" />
              <YAxis />
              <Tooltip />
              <Bar dataKey="count" fill="#981e32" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (chartType === 'line') {
      const lineQueries = queries.length > 0
        ? queries
        : [...new Set(results.map(result => result.query).filter(Boolean))];
      const series = lineQueries.map((searchQuery, index) => ({
        searchQuery,
        dataKey: `query${index}`,
      }));
      const lineData = selectedFiles.map(file => {
        const point = { name: file.name };
        series.forEach(({ searchQuery, dataKey }) => {
          point[dataKey] = results.filter(
            result => result.fileId === file.id && result.query === searchQuery
          ).length;
        });
        return point;
      });
      const lineColors = ['#981e32', '#5e6a71', '#238c2d', '#8700a8', '#e58a16'];
      return (
        <div style={{ width: '100%', height: 300 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={lineData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                dataKey="name"
                label={{ value: 'File', position: 'insideBottom', offset: -5 }}
              />
              <YAxis
                tickFormatter={value => value.toLocaleString()}
                label={{ value: 'Occurrences', angle: -90, position: 'insideLeft' }}
              />
              <Tooltip />
              {series.map(({ searchQuery, dataKey }, index) => (
                <Line
                  key={dataKey}
                  type="monotone"
                  dataKey={dataKey}
                  name={searchQuery}
                  stroke={lineColors[index % lineColors.length]}
                  dot={{ r: 3 }}
                  connectNulls
                />
              ))}
              {series.length > 1 && <Legend />}
            </LineChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (chartType === 'wordcloud') {
      const wordData = generateWordFrequency(sourceText);
      queries.filter(searchQuery => searchQuery.trim()).forEach(searchQuery => {
        const searchTermLower = searchQuery.toLowerCase();
        const existingIndex = wordData.findIndex(w => w.text === searchTermLower);
        if (existingIndex >= 0) {
          const [searchTerm] = wordData.splice(existingIndex, 1);
          wordData.unshift(searchTerm);
        } else {
          wordData.unshift({ text: searchTermLower, value: Math.max(...wordData.map(w => w.value)) });
        }
      });
      if (wordData.length === 0) {
        return (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: '#666' }}>
            <p>Not enough unique words to generate a word cloud.</p>
          </div>
        );
      }
      const maxFreq = Math.max(...wordData.map(w => w.value));
      const colors = ['#981e32', '#238c2d', '#5e6a71', '#8700a8', '#981e32', '#238c2d', '#5e6a71'];
      return (
        <div className="wordcloud-container">
          {wordData.map((word, idx) => {
            const sizeMultiplier = word.value / maxFreq;
            return (
              <span
                key={idx}
                className="wordcloud-word"
                title={`${word.text}: ${word.value} occurrences`}
                style={{
                  fontSize: `${12 + Math.pow(sizeMultiplier, 0.65) * 68}px`,
                  color: colors[idx % colors.length],
                  fontWeight: sizeMultiplier > 0.55 ? 700 : 500,
                }}
              >
                {word.text}
              </span>
            );
          })}
        </div>
      );
    }

    if (chartType === 'table') {
      return (
        <div style={{ overflowX: 'auto', marginTop: '0.8rem' }}>
          <table className="results-table">
            <thead>
              <tr><th>#</th><th>Position</th><th>Match</th><th>Context</th></tr>
            </thead>
            <tbody>
              {results.slice(0, 25).map((result, idx) => (
                <tr key={idx}>
                  <td>{idx + 1}</td>
                  <td>{result.start}</td>
                  <td><strong>{result.matchText}</strong></td>
                  <td>{result.context.substring(0, 50)}...</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ fontSize: '0.85rem', color: '#666', marginTop: '0.5rem' }}>
            Showing {Math.min(results.length, 25)} of {results.length} results
          </p>
        </div>
      );
    }
  };

  return (
    <SearchTool
      title="Data Visualization"
      subtitle="Search text and render a chart or table based on your results."
      uploadedFiles={uploadedFiles}
      multipleQueries
      extraRender={({ results, queries, sourceText, selectedFiles }) => (
        <div>
          <h3>Visualization Options</h3>
          <label>
            Chart type
            <select value={chartType} onChange={(e) => setChartType(e.target.value)}>
              <option value="bar">Bar Chart</option>
              <option value="line">Line Chart</option>
              <option value="wordcloud">Word Cloud</option>
              <option value="table">Results Table</option>
            </select>
          </label>
          <p style={{ marginTop: '0.6rem' }}>Total matches: <strong>{results.length}</strong></p>
          <div style={{ marginTop: '1.2rem', padding: '1rem', border: '1px solid #ecdcdf', borderRadius: '8px', background: '#fbf6f7' }}>
            {renderVisualization(chartType, results, queries, sourceText, selectedFiles)}
          </div>
        </div>
      )}
    />
  );
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(event.target.result || '');
    reader.onerror = () => reject(new Error('could not read file'));
    reader.readAsText(file);
  });
}

function formatFileSize(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

// D1 stores CURRENT_TIMESTAMP as UTC "YYYY-MM-DD HH:MM:SS".
function formatSavedDate(createdAt) {
  if (!createdAt) return '';
  return new Date(`${createdAt.replace(' ', 'T')}Z`).toLocaleDateString();
}

// Right-hand reading pane for the Corpora / Document Manager page.
function DocumentPreview({ file, corpusName, selectedCount = 0 }) {
  const words = useMemo(() => {
    const t = file?.content?.trim();
    return t ? t.split(/\s+/).length : 0;
  }, [file]);

  if (!file) {
    return (
      <aside className="doc-preview doc-preview-empty" aria-label="Document preview">
        <p>{selectedCount > 1 ? `${selectedCount} documents selected. Select just one to read it.` : 'Select a document to read it.'}</p>
      </aside>
    );
  }
  return (
    <aside className="doc-preview" aria-label={`Preview of ${file.name}`}>
      <header className="doc-preview-header">
        <h3>{file.name}</h3>
        <p className="saved-file-meta">
          {corpusName} · {words.toLocaleString()} word{words !== 1 ? 's' : ''} · {formatFileSize(file.size_bytes)}
        </p>
      </header>
      <div className="doc-preview-text">
        {file.content ? file.content : <span className="no-files">This document is empty.</span>}
      </div>
    </aside>
  );
}

// readOnly: regular users see the same library as "Corpora", without upload/edit controls.
// (The server rejects those writes from non-admins anyway; this only hides them.)
function DocumentManager({
  files, libraryStatus, saveFile, removeFiles, readOnly = false,
  corpora, activeCorpusId, moveFiles, createCorpus, renameCorpus, deleteCorpus,
}) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const { confirm, prompt, dialogElement } = useDialog();
  const [newCorpus, setNewCorpus] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [previewId, setPreviewId] = useState(null);   // read-only view: the file being read
  const anchorRef = useRef(null);          // last clicked id, for shift-range
  const selectAllRef = useRef(null);

  // Where new uploads go: 'new' = create a new corpus (named below), '' = Unassigned, otherwise a corpus id.
  const [uploadTarget, setUploadTarget] = useState('new');
  const [uploadCorpusName, setUploadCorpusName] = useState('');
  const uploadBlocked = uploadTarget === 'new' && !uploadCorpusName.trim();

  // If the chosen corpus is deleted, fall back to "create new".
  useEffect(() => {
    if (uploadTarget !== 'new' && uploadTarget !== '' && !corpora.some(c => String(c.id) === uploadTarget)) {
      setUploadTarget('new');
    }
  }, [corpora, uploadTarget]);

  // Saved-file list is grouped: one section per corpus, then Unassigned.
  const sections = [
    ...corpora.map(c => ({ id: c.id, name: c.name })),
    { id: null, name: 'Unassigned' },
  ];
  // Visual order of rows (section by section) - shift-click ranges follow this.
  const orderedFiles = useMemo(
    () => sections.flatMap(s => files.filter(f => (f.corpus_id ?? null) === s.id)),
    [files, corpora] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Drop ids of files that no longer exist (deleted, etc.).
  useEffect(() => {
    setSelected(prev => {
      const live = new Set(files.map(f => f.id));
      const next = new Set([...prev].filter(id => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [files]);

  const allSelected = orderedFiles.length > 0 && selected.size === orderedFiles.length;
  const someSelected = selected.size > 0 && !allSelected;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const run = async (fn) => {
    setError('');
    try { await fn(); } catch (err) { setError(err.message); }
  };

  // --- selection -----------------------------------------------------------
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(orderedFiles.map(f => f.id)));
    anchorRef.current = null;
  };

  const selectSection = (sectionFiles, on) => {
    setSelected(prev => {
      const next = new Set(prev);
      sectionFiles.forEach(f => (on ? next.add(f.id) : next.delete(f.id)));
      return next;
    });
  };

  // Click rules:
  //   checkbox            -> toggle that file
  //   Shift + click       -> select the range from the last clicked file
  //   Ctrl/Cmd + click    -> toggle that file
  //   plain click on row  -> select only that file
  const handleRowClick = (e, file) => {
    if (e.target.closest('button, select, a')) return;
    const isCheckbox = e.target.type === 'checkbox';
    const ids = orderedFiles.map(f => f.id);

    if (e.shiftKey && anchorRef.current !== null && ids.includes(anchorRef.current)) {
      window.getSelection()?.removeAllRanges();     // shift-click would also select page text
      const a = ids.indexOf(anchorRef.current);
      const b = ids.indexOf(file.id);
      const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSelected(prev => (e.ctrlKey || e.metaKey ? new Set([...prev, ...range]) : new Set(range)));
      return;                                        // keep the anchor, like a file explorer
    }
    if (isCheckbox || e.ctrlKey || e.metaKey) {
      setSelected(prev => {
        const next = new Set(prev);
        next.has(file.id) ? next.delete(file.id) : next.add(file.id);
        return next;
      });
    } else {
      setSelected(new Set([file.id]));
    }
    anchorRef.current = file.id;
  };

  const handleListKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelected(new Set(orderedFiles.map(f => f.id)));
    } else if (e.key === 'Escape') {
      setSelected(new Set());
    } else if (e.key === 'Delete' && selected.size > 0) {
      bulkDelete();
    }
  };

  // --- bulk actions --------------------------------------------------------
  const summarize = (verb, ok, failed) => {
    setStatus(ok > 0 ? `${verb} ${ok} file${ok !== 1 ? 's' : ''}.` : '');
    setError(failed.length ? `Could not ${verb.toLowerCase().replace(/d$/, '')} ${failed.length} file(s): ${failed.join('; ')}` : '');
  };

  const bulkMove = async (value) => {
    if (value === '__none__' || selected.size === 0 || busy) return;
    const corpusId = value === '' ? null : Number(value);
    const ids = [...selected].filter(id => {
      const f = files.find(x => x.id === id);
      return f && (f.corpus_id ?? null) !== corpusId;      // skip files already there
    });
    if (ids.length === 0) { setStatus('Selected files are already in that corpus.'); return; }
    setBusy(true); setError(''); setStatus('');
    try {
      const { succeeded, failures } = await moveFiles(ids, corpusId);
      const target = corpusId === null ? 'Unassigned' : corpora.find(c => c.id === corpusId)?.name;
      summarize(`Moved to ${target}:`, succeeded.length, failures);
      if (failures.length === 0) setSelected(new Set());
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  };

  const bulkDelete = async () => {
    if (selected.size === 0 || busy) return;
    const n = selected.size;
    const names = files.filter(f => selected.has(f.id)).slice(0, 5).map(f => `• ${f.name}`).join('\n');
    const more = n > 5 ? `\n…and ${n - 5} more` : '';
    if (!(await confirm(`Delete ${n} file${n !== 1 ? 's' : ''} and all of their annotations? This cannot be undone.\n\n${names}${more}`, { title: 'Delete files', confirmLabel: `Delete ${n}` }))) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const { succeeded, failures } = await removeFiles([...selected]);
      summarize('Deleted', succeeded.length, failures);
      setSelected(new Set(failures.length ? [...selected].filter(id => !succeeded.includes(id)) : []));
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  };

  // --- uploads -------------------------------------------------------------
  // Works out which corpus new files go into, creating it first if "Create new corpus" is chosen.
  // After creating, the dropdown switches to the new corpus so the next upload doesn't try to create it again.
  const resolveUploadCorpus = async () => {
    if (uploadTarget === '') return { id: null, name: 'Unassigned' };
    if (uploadTarget !== 'new') {
      const c = corpora.find(x => String(x.id) === uploadTarget);
      return { id: c.id, name: c.name };
    }
    const name = uploadCorpusName.trim();
    // Typing the name of an existing corpus just uses it, instead of failing with a duplicate-name error.
    const c = corpora.find(x => x.name.toLowerCase() === name.toLowerCase()) ?? await createCorpus(name);
    setUploadTarget(String(c.id));
    setUploadCorpusName('');
    return { id: c.id, name: c.name };
  };

  const loadFiles = async (selectedFiles) => {
    if (!selectedFiles || selectedFiles.length === 0) return;
    if (uploadBlocked) {
      setError('Enter a name for the new corpus first, or choose an existing corpus.');
      return;
    }
    const validFiles = Array.from(selectedFiles).filter(file =>
      file.type.includes('text') || file.name.endsWith('.txt')
    );
    if (validFiles.length === 0) {
      setError('Please select only plain text (.txt) files.');
      return;
    }
    setLoading(true);
    let target;
    try {
      target = await resolveUploadCorpus();
    } catch (err) {
      setError(`Could not create corpus: ${err.message}`);
      setLoading(false);
      return;
    }
    setStatus(`Saving ${validFiles.length} file(s) to ${target.name}...`);
    const failures = [];
    for (const file of validFiles) {
      try {
        await saveFile(file.name, await readFileAsText(file), target.id);
      } catch (err) {
        failures.push(`${file.name} (${err.message})`);
      }
    }
    const savedCount = validFiles.length - failures.length;
    setStatus(savedCount > 0 ? `Saved ${savedCount} file(s) to ${target.name}` : '');
    setError(failures.length > 0 ? `Could not save: ${failures.join('; ')}` : '');
    setLoading(false);
  };

  const loadFromUrl = async (url, name) => {
    setLoading(true);
    setError('');
    setStatus('Loading document from OneDrive...');
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Fetch failed with ${response.status}`);
      const text = await response.text();
      const target = await resolveUploadCorpus();
      await saveFile(name, text, target.id);
      setStatus(`Saved OneDrive file: ${name} to ${target.name}`);
    } catch (err) {
      setError(`Unable to load file from OneDrive: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const onSelectFile = (event) => {
    const input = event.target;
    setError(''); setStatus('');
    loadFiles(input.files).finally(() => { input.value = ''; });
  };

  const onDrop = (event) => {
    event.preventDefault();
    setError(''); setStatus('');
    loadFiles(event.dataTransfer.files);
  };

  const openOneDrivePicker = () => {
    setError('');
    if (uploadBlocked) {
      setError('Enter a name for the new corpus first, or choose an existing corpus.');
      return;
    }
    const initPicker = () => {
      if (!window.OneDrive?.open) { setError('OneDrive picker is not available.'); return; }
      window.OneDrive.open({
        clientId: '<YOUR_ONEDRIVE_APP_CLIENT_ID>',
        action: 'download',
        multiSelect: false,
        advanced: { filter: '.txt', redirectUri: window.location.origin },
        success: (files) => {
          const selected = Array.isArray(files) ? files : files?.value || [];
          if (!selected.length) { setError('No file selected from OneDrive.'); return; }
          const file = selected[0];
          const downloadUrl = file['@microsoft.graph.downloadUrl'] || file.downloadUrl || file.url || file.webUrl;
          if (!downloadUrl) { setError('Unable to get a download URL for the selected file.'); return; }
          loadFromUrl(downloadUrl, file.name || 'OneDrive document');
        },
        cancel: () => setStatus('OneDrive picker closed.'),
        error: (err) => setError(`OneDrive picker error: ${err?.message || JSON.stringify(err)}`),
      });
    };
    if (window.OneDrive) { initPicker(); return; }
    const script = document.createElement('script');
    script.src = 'https://js.live.net/v7.2/OneDrive.js';
    script.onload = initPicker;
    script.onerror = () => setError('Failed to load the OneDrive picker script.');
    document.body.appendChild(script);
  };

  const corpusNameOf = (file) =>
    corpora.find(c => c.id === (file?.corpus_id ?? null))?.name ?? 'Unassigned';

  if (readOnly) {
    const previewFile = files.find(f => f.id === previewId) ?? null;
    return (
      <ToolPage title="Corpora" subtitle="The documents available to the analysis tools, grouped by corpus. Click a document to read it. Choose which corpus to work with from the picker in the sidebar.">
        <div className="doc-manager-card doc-manager-saved">
          <h3>Documents ({files.length})</h3>
          {libraryStatus.loading && <p>Loading documents...</p>}
          {libraryStatus.error && <div className="error">{libraryStatus.error}</div>}
          {!libraryStatus.loading && !libraryStatus.error && files.length === 0 && <p>No documents have been added yet.</p>}
          {files.length > 0 && (
            <div className="library-split">
              <div className="library-list">
                {sections.map(s => {
                  const inSection = files.filter(f => (f.corpus_id ?? null) === s.id);
                  if (inSection.length === 0) return null;
                  return (
                    <div key={s.id ?? 'none'}>
                      <h4 className="section-heading">
                        {s.name} ({inSection.length}){s.id === activeCorpusId && ' · selected'}
                      </h4>
                      <ul className="saved-file-list">
                        {inSection.map(file => {
                          const isOpen = file.id === previewId;
                          return (
                            <li
                              key={file.id}
                              className={`selectable-row${isOpen ? ' selected' : ''}`}
                              role="button" tabIndex={0} aria-pressed={isOpen}
                              onClick={() => setPreviewId(file.id)}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPreviewId(file.id); }
                              }}
                            >
                              <span className="file-name" title={file.name}>{file.name}</span>
                              <span className="saved-file-meta">{formatFileSize(file.size_bytes)} · {formatSavedDate(file.created_at)}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
              <DocumentPreview file={previewFile} corpusName={corpusNameOf(previewFile)} />
            </div>
          )}
        </div>
      </ToolPage>
    );
  }

  // Admin view: preview whichever file is selected, when exactly one is.
  const adminPreview = selected.size === 1 ? files.find(f => selected.has(f.id)) ?? null : null;

  return (
    <ToolPage title="Document Manager" subtitle="Upload documents to save them for the keyword and annotation tools. Saved documents stay after a refresh.">
      <div
        className="doc-manager-grid"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '1rem', width: '100%', alignItems: 'stretch' }}
      >
        <div className="doc-manager-card" style={{ width: '100%', boxSizing: 'border-box' }} onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
          <h3>Local files</h3>
          <p>Upload one or more plain text documents from your computer.</p>
          <label className="upload-destination-label">
            Add files to
            <div className="annotate-input-row">
              <select
                value={uploadTarget}
                onChange={e => setUploadTarget(e.target.value)}
                disabled={loading}
                aria-label="Corpus to add uploaded files to"
              >
                <option value="new">+ Create new corpus…</option>
                {corpora.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
                <option value="">Unassigned</option>
              </select>
              {uploadTarget === 'new' && (
                <input
                  value={uploadCorpusName}
                  onChange={e => setUploadCorpusName(e.target.value)}
                  placeholder="New corpus name"
                  disabled={loading}
                  aria-label="New corpus name"
                />
              )}
            </div>
          </label>
          {uploadBlocked && <p className="saved-file-meta">Enter a name for the new corpus to enable uploading.</p>}
          <input type="file" accept=".txt,text/plain" onChange={onSelectFile} multiple disabled={loading || uploadBlocked} />
        </div>
        <div className="doc-manager-card" style={{ width: '100%', boxSizing: 'border-box' }}>
          <h3>OneDrive</h3>
          <p>Choose a text file from OneDrive for searching and review.</p>
          <button type="button" className="run-search" onClick={openOneDrivePicker} disabled>
            Select from OneDrive
          </button>
          <p className="saved-file-meta">OneDrive upload is currently nonfunctional.</p>
        </div>
      </div>

      <div className="doc-manager-status">
        {status && <div className="status-message">{status}</div>}
        {error && <div className="error">{error}</div>}
      </div>

      <div className="doc-manager-card">
        <h3>Corpora</h3>
        <div className="annotate-input-row">
          <input
            value={newCorpus}
            onChange={e => setNewCorpus(e.target.value)}
            placeholder="New corpus name"
          />
          <button
            className="run-search" type="button" disabled={!newCorpus.trim()}
            onClick={() => run(async () => { await createCorpus(newCorpus.trim()); setNewCorpus(''); })}
          >
            Create
          </button>
        </div>
        {corpora.length === 0 && <p>No corpora yet.</p>}
        <ul className="saved-file-list">
          {corpora.map(c => (
            <li key={c.id}>
              <span className="file-name">{c.name}</span>
              <button
                type="button" className="annotate-item-delete"
                onClick={async () => {
                  const n = await prompt('Rename corpus', c.name);
                  if (n?.trim()) run(() => renameCorpus(c.id, n));
                }}
              >
                Rename
              </button>
              <button
                type="button" className="annotate-item-delete"
                onClick={async () => {
                  if (await confirm(`Delete corpus "${c.name}"? Its files will become unassigned, not deleted.`, { title: 'Delete corpus' })) {
                    run(() => deleteCorpus(c.id));
                  }
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="doc-manager-card doc-manager-saved">
        <h3>Saved documents ({files.length})</h3>
        {libraryStatus.loading && <p>Loading saved documents...</p>}
        {libraryStatus.error && <div className="error">{libraryStatus.error}</div>}
        {!libraryStatus.loading && !libraryStatus.error && files.length === 0 && <p>No documents saved yet.</p>}

        <div className={files.length > 0 ? 'library-split' : undefined}>
        <div className="library-list">
        {files.length > 0 && (
          <div className="bulk-bar" role="toolbar" aria-label="Bulk actions">
            <label className="bulk-select-all">
              <input ref={selectAllRef} type="checkbox" checked={allSelected} onChange={toggleAll} />
              {selected.size > 0 ? `${selected.size} selected` : 'Select all'}
            </label>
            {selected.size > 0 && (
              <>
                <select
                  value="__none__"
                  onChange={e => bulkMove(e.target.value)}
                  disabled={busy}
                  aria-label="Move selected files to corpus"
                >
                  <option value="__none__" disabled>Move to…</option>
                  <option value="">Unassigned</option>
                  {corpora.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className="bulk-delete" onClick={bulkDelete} disabled={busy}>
                  {busy ? 'Working…' : `Delete ${selected.size}`}
                </button>
                <button type="button" className="annotate-item-delete" onClick={() => setSelected(new Set())} disabled={busy}>
                  Clear
                </button>
              </>
            )}
            <span className="bulk-hint">Shift-click selects a range · Ctrl/⌘-click toggles one</span>
          </div>
        )}

        <div onKeyDown={handleListKeyDown} tabIndex={-1} className="selectable-list">
          {sections.map(s => {
            const inSection = files.filter(f => (f.corpus_id ?? null) === s.id);
            if (inSection.length === 0) return null;
            const selectedHere = inSection.filter(f => selected.has(f.id)).length;
            return (
              <div key={s.id ?? 'none'}>
                <h4 className="section-heading">
                  <input
                    type="checkbox"
                    aria-label={`Select all in ${s.name}`}
                    checked={selectedHere === inSection.length}
                    ref={el => { if (el) el.indeterminate = selectedHere > 0 && selectedHere < inSection.length; }}
                    onChange={e => selectSection(inSection, e.target.checked)}
                  />
                  {s.name} ({inSection.length})
                </h4>
                <ul className="saved-file-list">
                  {inSection.map(file => {
                    const isSel = selected.has(file.id);
                    return (
                      <li
                        key={file.id}
                        className={`selectable-row${isSel ? ' selected' : ''}`}
                        aria-selected={isSel}
                        onClick={(e) => handleRowClick(e, file)}
                      >
                        <input type="checkbox" checked={isSel} onChange={() => {}} aria-label={`Select ${file.name}`} />
                        <span className="file-name" title={file.name}>{file.name}</span>
                        <span className="saved-file-meta">{formatFileSize(file.size_bytes)} · {formatSavedDate(file.created_at)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
        </div>
        {files.length > 0 && (
          <DocumentPreview file={adminPreview} corpusName={corpusNameOf(adminPreview)} selectedCount={selected.size} />
        )}
        </div>
      </div>
      {dialogElement}
    </ToolPage>
  );
}

// Decides what to show: sign-in, forced password change, or the app.
// The server enforces every permission; hiding tabs here is only for convenience.
export default function App() {
  const [user, setUser] = useState(undefined); // undefined = checking, null = signed out

  useEffect(() => {
    api.me().then(r => setUser(r.user)).catch(() => setUser(null));
    setSessionLostHandler((code) => {
      if (code === 'PASSWORD_CHANGE_REQUIRED') setUser(u => (u ? { ...u, mustChangePassword: true } : u));
      else { Object.keys(kwicCache).forEach(k => delete kwicCache[k]); setUser(null); }
    });
  }, []);

  const signOut = async () => {
    try { await api.logout(); } catch { /* already signed out */ }
    // Drop saved KWIC searches/results so the next person on this computer can't see them.
    Object.keys(kwicCache).forEach(k => delete kwicCache[k]);
    setUser(null);
  };

  if (user === undefined) return <div className="auth-page"><p className="auth-loading">Loading…</p></div>;
  if (user === null) return <SignInScreen onSignedIn={setUser} />;
  if (user.mustChangePassword) return <ForcedPasswordChange user={user} onDone={setUser} onSignOut={signOut} />;
  // key: a different account gets a fresh workspace (no leftover state from the previous user)
  return <Workspace key={user.id} user={user} onUserChange={setUser} onSignOut={signOut} />;
}

function Workspace({ user, onUserChange, onSignOut }) {
  const isAdmin = user.role === 'admin';
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [libraryStatus, setLibraryStatus] = useState({ loading: true, error: '' });
  const [corpora, setCorpora] = useState([]);
  const [activeCorpusId, setActiveCorpusId] = useState(() => {
    const v = localStorage.getItem('activeCorpusId');
    return v ? Number(v) : null;   // null = Unassigned
  });

  // Load every saved document (with its text) once, so all tools can use them.
  useEffect(() => {
    api.listFilesWithContent()
      .then(files => {
        setUploadedFiles(files);
        setLibraryStatus({ loading: false, error: '' });
      })
      .catch(err => setLibraryStatus({ loading: false, error: `Could not load saved documents: ${err.message}` }));
  }, []);

  useEffect(() => {
    api.listCorpora()
      .then(list => {
        setCorpora(list);
        // forget a saved corpus that no longer exists
        setActiveCorpusId(cur => (list.some(c => c.id === cur) ? cur : null));
      })
      .catch(err => setLibraryStatus(s => ({ ...s, error: `Could not load corpora: ${err.message}` })));
  }, []);

  const changeCorpus = (id) => {
    setActiveCorpusId(id);
    if (id === null) localStorage.removeItem('activeCorpusId');
    else localStorage.setItem('activeCorpusId', String(id));
    };

  // Memoized: AnnotateTool resets its selection whenever this array's identity changes.
  const scopedFiles = useMemo(
    () => uploadedFiles.filter(f => (f.corpus_id ?? null) === activeCorpusId),
    [uploadedFiles, activeCorpusId]
  );

  // New uploads go into the corpus chosen in Document Manager (falls back to the active corpus)
  const saveFile = async (name, content, corpusId = activeCorpusId) => {
    const saved = await api.uploadFile(name, content, corpusId);
    setUploadedFiles(prev => [{ ...saved, content }, ...prev]);
  };

  // The server returns the ids it actually changed; anything missing was already gone.
  const missing = (ids, done) => ids
    .filter(id => !done.has(id))
    .map(id => `${uploadedFiles.find(f => f.id === id)?.name ?? id} (not found)`);

  const moveFiles = async (ids, corpusId) => {
    const { ids: changed } = await api.bulkMoveFiles(ids, corpusId);
    const done = new Set(changed);
    setUploadedFiles(prev => prev.map(f => done.has(f.id) ? { ...f, corpus_id: corpusId } : f));
    return { succeeded: changed, failures: missing(ids, done) };
  };

  const removeFiles = async (ids) => {
    const { ids: changed } = await api.bulkDeleteFiles(ids);
    const done = new Set(changed);
    setUploadedFiles(prev => prev.filter(f => !done.has(f.id)));
    return { succeeded: changed, failures: missing(ids, done) };
  };

  const createCorpus = async (name) => {
    const c = await api.createCorpus(name);
    setCorpora(prev => [...prev, c].sort((a, b) => a.name.localeCompare(b.name)));
    changeCorpus(c.id);
    return c;
  };

  const renameCorpus = async (id, name) => {
    const c = await api.renameCorpus(id, name);
    setCorpora(prev => prev.map(x => x.id === id ? c : x).sort((a, b) => a.name.localeCompare(b.name)));
  };

  const deleteCorpus = async (id) => {
    await api.deleteCorpus(id);
    setCorpora(prev => prev.filter(c => c.id !== id));
    setUploadedFiles(prev => prev.map(f => f.corpus_id === id ? { ...f, corpus_id: null } : f));
    if (activeCorpusId === id) changeCorpus(null);
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">WSU Corpus Analysis</div>

        <div className="corpus-picker">
          <label>Selected Corpus</label>
          <select value={activeCorpusId ?? ''} onChange={e => changeCorpus(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Unassigned ({uploadedFiles.filter(f => f.corpus_id == null).length})</option>
            {corpora.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({uploadedFiles.filter(f => f.corpus_id === c.id).length})
              </option>
            ))}
          </select>
        </div>

        <nav>
          <NavLink to="/corpora" className={({ isActive }) => (isActive ? 'active' : '')}>{isAdmin ? 'Document Manager' : 'Corpora'}</NavLink>
          <NavLink to="/keyword-context" className={({ isActive }) => (isActive ? 'active' : '')}>Keyword in Context</NavLink>
          <NavLink to="/annotate" className={({ isActive }) => (isActive ? 'active' : '')}>Annotate</NavLink>
          <NavLink to="/data-visualization" className={({ isActive }) => (isActive ? 'active' : '')}>Data Visualization</NavLink>
          {isAdmin && <NavLink to="/admin" className={({ isActive }) => (isActive ? 'active' : '')}>Admin</NavLink>}
        </nav>
        
        <div className="sidebar-account">
          <div className="sidebar-account-name">{user.name}</div>
          <div className="sidebar-account-email">{user.email}</div>
          <span className={`role-badge ${user.role}`}>{isAdmin ? 'Admin' : 'User'}</span>
          <div className="sidebar-account-actions">
            <button type="button" onClick={() => setShowPasswordForm(true)}>Change password</button>
            <button type="button" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </aside>
      {showPasswordForm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Change password">
          <div className="modal-card">
            <h2>Change password</h2>
            <p className="admin-muted">You'll stay signed in here; other devices are signed out.</p>
            <ChangePasswordForm
              onCancel={() => setShowPasswordForm(false)}
              onDone={(u) => { setShowPasswordForm(false); onUserChange(u); }} />
          </div>
        </div>
      )}
      <main className="main-content">
        <Routes>
          <Route path="/" element={<Navigate to="/corpora" replace />} />
          <Route path="/corpora" element={
            <DocumentManager files={uploadedFiles} libraryStatus={libraryStatus} saveFile={saveFile}
              removeFiles={removeFiles} moveFiles={moveFiles} readOnly={!isAdmin}
              corpora={corpora} activeCorpusId={activeCorpusId}
              createCorpus={createCorpus} renameCorpus={renameCorpus} deleteCorpus={deleteCorpus} />
          } />
          {/* Old addresses, so existing bookmarks still work */}
          <Route path="/dashboard" element={<Navigate to="/corpora" replace />} />
          <Route path="/document-manager" element={<Navigate to="/corpora" replace />} />
          <Route path="/admin" element={isAdmin ? <AdminPanel currentUser={user} /> : <Navigate to="/corpora" replace />} />
          <Route path="/keyword-context" element={<KeywordContextTool uploadedFiles={scopedFiles} />} />
          <Route path="/annotate" element={<AnnotateTool uploadedFiles={scopedFiles} />} />
          <Route path="/data-visualization" element={<DataVisualizationTool uploadedFiles={scopedFiles} />} />
          <Route path="*" element={<h2>Page not found</h2>} />
        </Routes>
      </main>
    </div>
  );
}
