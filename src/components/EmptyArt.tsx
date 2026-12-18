/** Ilustrações leves no estilo Prancha (papel quente + teal) para estados vazios. */
export function EmptyArt({ kind }: { kind: 'library' | 'search' }) {
  if (kind === 'library') {
    return (
      <svg className="empty-art" width="176" height="116" viewBox="0 0 176 116" fill="none" aria-hidden="true">
        <ellipse cx="88" cy="104" rx="60" ry="7" fill="#1b1a17" opacity="0.07" />
        {/* livro deitado */}
        <rect x="30" y="80" width="116" height="18" rx="2" fill="#e3eeed" stroke="#1d5b63" strokeWidth="1.4" />
        <path d="M42 80v18" stroke="#1d5b63" strokeWidth="1.4" />
        <path d="M52 89h58" stroke="#b5d0ce" strokeWidth="1.6" strokeLinecap="round" />
        {/* livro em pé */}
        <rect x="44" y="34" width="24" height="46" rx="2" fill="#faf9f5" stroke="#5f5c55" strokeWidth="1.4" />
        <path d="M52 34v46" stroke="#c7c3b8" strokeWidth="1.2" />
        <path d="M60 46h4M60 52h4" stroke="#c7c3b8" strokeWidth="1.4" strokeLinecap="round" />
        {/* folhas */}
        <rect x="74" y="24" width="58" height="56" rx="2" fill="#ffffff" stroke="#5f5c55" strokeWidth="1.4" />
        <path d="M84 38h36M84 46h40M84 54h28M84 62h32" stroke="#c7c3b8" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M118 24v14l6-4 6 4V24" fill="#1d5b63" />
        <circle cx="132" cy="20" r="9" fill="#e3eeed" stroke="#1d5b63" strokeWidth="1.4" />
        <path d="M128 20h8M132 16v8" stroke="#1d5b63" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="empty-art" width="176" height="116" viewBox="0 0 176 116" fill="none" aria-hidden="true">
      <ellipse cx="88" cy="104" rx="54" ry="7" fill="#1b1a17" opacity="0.07" />
      <rect x="40" y="16" width="76" height="80" rx="3" fill="#ffffff" stroke="#5f5c55" strokeWidth="1.4" />
      <path d="M54 34h44M54 44h48M54 54h30M54 64h40M54 74h24" stroke="#d8d5cc" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="112" cy="70" r="20" fill="#e3eeed" fillOpacity="0.72" stroke="#1d5b63" strokeWidth="2" />
      <path d="M126 84l15 15" stroke="#1d5b63" strokeWidth="3" strokeLinecap="round" />
      <path d="M105 70h14" stroke="#1d5b63" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
