'use strict';

// 각 화면에서 공통으로 쓰는 SVG
const ICON_PANEL_L = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M6 2.5v11"/></svg>';
const ICON_PANEL_R = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M10 2.5v11"/></svg>';

// 내비 아이콘 (선, currentColor)
const navSvg = (d) => `<svg class="ni" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const NAV_I = {
  home: navSvg('<path d="M2.6 7.2 8 2.8l5.4 4.4v6a.9.9 0 0 1-.9.9H9.6V10H6.4v4.1H3.5a.9.9 0 0 1-.9-.9z"/>'),
  mat: navSvg('<rect x="2.5" y="5.3" width="11" height="8.2" rx="1.6"/><path d="M4.3 3.4h7.4M6.2 1.8h3.6M6 8.6h4"/>'),
  spec: navSvg('<rect x="2.3" y="2.3" width="11.4" height="8.4" rx="1.4"/><path d="M4.8 5h6.4M4.8 7.4h3.4"/><circle cx="10.6" cy="10.6" r="2"/><path d="m9.6 12.4-.5 2.1 1.5-.8 1.5.8-.5-2.1"/>'),
  search: navSvg('<circle cx="7" cy="7" r="4.4"/><path d="m10.3 10.3 3.3 3.3"/>'),
  trash: navSvg('<path d="M2.6 4.3h10.8M6.3 4.3V2.8h3.4v1.5M3.9 4.3l.7 8.6a1.1 1.1 0 0 0 1.1 1h4.6a1.1 1.1 0 0 0 1.1-1l.7-8.6M6.6 7v4.2M9.4 7v4.2"/>'),
  download: navSvg('<path d="M8 2.3v7.6M4.9 7l3.1 3.1L11.1 7M2.8 11.2v1.3a1.2 1.2 0 0 0 1.2 1.2h8a1.2 1.2 0 0 0 1.2-1.2v-1.3"/>'),
  folder: navSvg('<path d="M2.3 4.8a1.3 1.3 0 0 1 1.3-1.3h2.7l1.4 1.5h4.7a1.3 1.3 0 0 1 1.3 1.3v5.6a1.3 1.3 0 0 1-1.3 1.3H3.6a1.3 1.3 0 0 1-1.3-1.3z"/>'),
  moon: navSvg('<path d="M13.2 9.6A5.4 5.4 0 0 1 6.4 2.8a5.4 5.4 0 1 0 6.8 6.8z"/>'),
  sun: navSvg('<circle cx="8" cy="8" r="2.8"/><path d="M8 1.6v1.3M8 13.1v1.3M1.6 8h1.3M13.1 8h1.3M3.5 3.5l.9.9M11.6 11.6l.9.9M3.5 12.5l.9-.9M11.6 4.4l.9-.9"/>'),
};

// 더하기 아이콘: 목록 위 추가 버튼 · 빈 화면 큰 버튼에서 같이 씀
const PLUS_I = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3.3v9.4M3.3 8h9.4"/></svg>';
const UPLOAD_I = '<svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V2.8M4.9 5.6 8 2.5l3.1 3.1M2.8 9.8v1.7a2 2 0 0 0 2 2h6.4a2 2 0 0 0 2-2V9.8"/></svg>';
