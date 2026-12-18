import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export default function MigrationNotice() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!open) return;
    const onKey = event => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="migration-backdrop" onMouseDown={event => event.target === event.currentTarget && setOpen(false)}>
      <section className="migration-dialog" role="dialog" aria-modal="true" aria-labelledby="migration-title">
        <button type="button" className="migration-close" aria-label="关闭并继续登录" onClick={() => setOpen(false)}><X size={20} /></button>
        <img className="migration-qr" src="/icons/gh_17929a274f4c_1280.jpg" alt="同窗进阶微信小程序码" />
        <h2 id="migration-title">业务已迁移到小程序</h2>
        <p>请微信扫码进入</p>
        <small>关闭后可继续登录网页端</small>
        <button type="button" className="button button-secondary button-md migration-continue" onClick={() => setOpen(false)}>关闭并继续登录</button>
      </section>
    </div>,
    document.body
  );
}
