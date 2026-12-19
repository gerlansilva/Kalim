import type { CSSProperties } from 'react';

type IconName =
  | 'home'
  | 'doclist'
  | 'user'
  | 'edit'
  | 'users'
  | 'building'
  | 'globe'
  | 'plus'
  | 'search'
  | 'settings'
  | 'download'
  | 'trash'
  | 'refresh'
  | 'folder'
  | 'file'
  | 'external'
  | 'sparkles'
  | 'check'
  | 'x'
  | 'chevron'
  | 'book'
  | 'cloud'
  | 'git'
  | 'alert'
  | 'info'
  | 'star'
  | 'columns'
  | 'filter'
  | 'copy'
  | 'list'
  | 'tag'
  | 'paste'
  | 'chevronLeft'
  | 'chevronRight'
  | 'menu'
  | 'quote'
  | 'cursor'
  | 'comment'
  | 'highlighter'
  | 'underline'
  | 'strikethrough'
  | 'shapes'
  | 'oval'
  | 'arrow'
  | 'draw'
  | 'text'
  | 'grid'
  | 'more'
  | 'zoomIn'
  | 'zoomOut'
  | 'panelLeft'
  | 'paperclip'
  | 'grip'
  | 'upload'
  | 'link';

const PATHS: Record<IconName, string> = {
  home: 'M4 11 12 4l8 7M6 10v9h12v-9M10 19v-5h4v5',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7.4-2.1 1.5 1.2-1.8 3.1-1.8-.6a7.6 7.6 0 0 1-1.7 1l-.3 1.9h-3.6l-.3-1.9a7.6 7.6 0 0 1-1.7-1l-1.8.6-1.8-3.1 1.5-1.2a7.8 7.8 0 0 1 0-2l-1.5-1.2 1.8-3.1 1.8.6a7.6 7.6 0 0 1 1.7-1l.3-1.9h3.6l.3 1.9a7.6 7.6 0 0 1 1.7 1l1.8-.6 1.8 3.1-1.5 1.2a7.8 7.8 0 0 1 0 2Z',
  download: 'M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 19h16',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v6M14 11v6',
  refresh: 'M20 11a8 8 0 0 0-14.7-3.7L4 9m0-5v5h5M4 13a8 8 0 0 0 14.7 3.7L20 15m0 5v-5h-5',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  file: 'M6 3h8l4 4v14H6V3Zm8 0v4h4',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  sparkles: 'm12 3 1.6 4.9L18.5 9.5l-4.9 1.6L12 16l-1.6-4.9L5.5 9.5l4.9-1.6L12 3Zm7 10 .8 2.2L22 16l-2.2.8L19 19l-.8-2.2L16 16l2.2-.8L19 13ZM5 14l.7 1.8L7.5 16.5l-1.8.7L5 19l-.7-1.8L2.5 16.5l1.8-.7L5 14Z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6 6 18',
  chevron: 'm8 10 4 4 4-4',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Zm2 14a2 2 0 0 1 2-2h11',
  cloud: 'M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 9a4.5 4.5 0 0 1 .5 9H7Z',
  doclist: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  user: 'M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  git: 'M6 3v12M18 9a9 9 0 0 1-9 9M21 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  alert: 'M12 4 2.5 20h19L12 4Zm0 6v5m0 3h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v5m0-8h.01',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z',
  columns: 'M4 5h16v14H4V5Zm5.3 0v14M14.7 5v14',
  filter: 'M4 5h16l-6 7.5V19l-4 2v-8.5L4 5Z',
  copy: 'M9 9h11v11H9V9ZM5 15H4V4h11v1',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  tag: 'M3 12V4h8l10 10-8 8L3 12Zm5-3h.01',
  users: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 9v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  building: 'M4 21V4l8-2v19M12 8l8 2v11M2 21h20M8 8h.01M8 12h.01M8 16h.01M16 14h.01M16 18h.01',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20',
  paste: 'M9 4h6v3H9V4ZM7 5H5v15h14V5h-2M9 12h6m-6 4h4',
  chevronLeft: 'm14 6-6 6 6 6',
  chevronRight: 'm10 6 6 6-6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Zm9.5-13.5 4 4',
  quote: 'M5 11h5v5H5v-5Zm0 0c0-3 1.6-5 4.5-6M14 11h5v5h-5v-5Zm0 0c0-3 1.6-5 4.5-6',
  cursor: 'M5 3l14 8-6.2 1.6L10 19 5 3Z',
  comment: 'M4 5h16v11H10l-5 4v-3.5H4V5Zm8 2.5v6m-3-3h6',
  highlighter: 'M14.5 4.5l5 5L11 18l-4.5 1 1-4.5 7-10ZM5 21h14',
  underline: 'M6 4v7a6 6 0 0 0 12 0V4M5 20h14',
  strikethrough: 'M5 12h14M16 6.2A4.2 3.2 0 0 0 12 4c-2.3 0-4 1.2-4 3 0 1.6 1.5 2.4 4 3 2.5.6 4 1.3 4 3 0 1.8-1.8 3-4 3a4.3 3.3 0 0 1-4-2',
  shapes: 'M5 5h14v14H5V5Z',
  oval: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7Z',
  arrow: 'M5 19 19 5M11 5h8v8',
  draw: 'M3 20c3-.6 5.4-2.8 6.6-5.6L17 6l1.8 1.8L11 15.4C9 18 6 19.7 3 20Zm11-16 3.5-1 2.5 2.5-1 3.5',
  text: 'M5 5h14M12 5v14M9 19h6',
  grid: 'M4 4h6.5v6.5H4V4Zm9.5 0H20v6.5h-6.5V4ZM4 13.5h6.5V20H4v-6.5Zm9.5 0H20V20h-6.5v-6.5Z',
  more: 'M6 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M16 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  zoomIn: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35M8 11h6M11 8v6',
  zoomOut: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35M8 11h6',
  panelLeft: 'M4 5h16v14H4V5Zm6 0v14M15 9l-3 3 3 3',
  paperclip: 'M21 11.5 12.4 20a5.6 5.6 0 0 1-8-8l8.6-8.5a3.8 3.8 0 0 1 5.4 5.4l-8.6 8.5a1.9 1.9 0 0 1-2.7-2.7l7.9-7.8',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  upload: 'M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 20h16',
  link: 'M10.5 13.5a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7L12 6.2M13.5 10.5a4 4 0 0 0-5.7 0L5 13.3a4 4 0 0 0 5.7 5.7l1.3-1.2',
};

export function Icon({ name, size = 16, style, className }: { name: IconName; size?: number; style?: CSSProperties; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export type { IconName };
