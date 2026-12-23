/** Frame for the pages anyone can open without signing in: one centred column, phone first. */
import { useEffect } from 'react';
import './Referrals.css';

export default function PublicPage({ title, subtitle, children }) {
  useEffect(() => { document.title = title; }, [title]);
  return (
    <main className="ref-public">
      <div className="ref-public-box">
        <header>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}
