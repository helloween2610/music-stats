import { MAC_DESKTOP } from '@/config';
import { type Ref, CSSProperties, Fragment, ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { longPress } from "@/lib/long-press";
import { shouldReduceMotion } from "@/lib/motion-preference";

type Any = any;

export function Flags({ cold }: { hot?: boolean; cold?: boolean }) {
  return (
    <>
      {cold && <div className="flag-cold">!!!</div>}
    </>
  );
}

// Ảnh bìa / avatar. Chưa có ảnh hoặc ảnh lỗi thì hiện chữ viết tắt.
export function Thumb({ ini, img, round, size = 40, style, label, onImageError, elementRef }: { ini: string; img?: string; round?: boolean; size?: number; style?: CSSProperties; label?: string; onImageError?:()=>void; elementRef?:Ref<HTMLDivElement> }) {
  return (
    <div ref={elementRef} key={img || "empty"} className={"thumb" + (round ? " round" : "") + (img ? " has-image" : "")} style={{ width: size, height: size, position: "relative", overflow: "hidden", ...style }}>
      <span className="thumb-fallback-label">{label ?? ini}</span>
      {img && (
        <img
          src={img}
          loading="lazy"
          decoding="async"
          alt=""
          onError={(e) => { e.currentTarget.style.display = "none"; e.currentTarget.parentElement?.classList.add("image-error"); onImageError?.(); }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      )}
    </div>
  );
}

export function Chips({ items, wrap, compact, style }: { items: { label: string; active: boolean; onTap: () => void }[]; wrap?: boolean; compact?: boolean; style?: CSSProperties }) {
  return (
    <div className={"chips" + (wrap ? " wrap" : "") + (compact ? " compact" : "")} style={style}>
      {items.map((c) => (
        <button type="button" key={c.label} className="chip-hit" aria-pressed={c.active} onClick={c.onTap}>
          <div className={"chip" + (c.active ? " on" : "")}>{c.label}</div>
        </button>
      ))}
    </div>
  );
}

export function ScopeTabs({ items }: { items: { label: string; active: boolean; onTap: () => void }[] }) {
  return <div className="release-tabs scope-tabs" role="group" aria-label="Khoảng thời gian thống kê">
    {items.map(item => <button type="button" key={item.label} className={item.active ? 'on' : ''} aria-pressed={item.active} onClick={item.onTap}>{item.label}</button>)}
  </div>;
}

export function SegTabs({ items, scrollActive = false }: { items: { label: string; active: boolean; onTap: () => void }[]; scrollActive?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const activeLabel = items.find((item) => item.active)?.label;
  useEffect(() => {
    if (!scrollActive || !ref.current) return;
    const active = ref.current.querySelector<HTMLElement>(".seg-item.on");
    if (!active) return;
    const left=Math.max(0,active.offsetLeft+active.offsetWidth-ref.current.clientWidth);
    ref.current.scrollTo({left,behavior:shouldReduceMotion()?'auto':'smooth'});
  }, [activeLabel, scrollActive]);
  return (
    <div className="seg" ref={ref} role="group" aria-label="Chọn mục">
      {items.map((c) => (
        <button type="button" key={c.label} className={"seg-item" + (c.active ? " on" : "")} aria-pressed={c.active} onClick={c.onTap}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

export const Sec = ({ children, anchor }: { children: ReactNode; anchor?: string }) => (
  <div className="sec" data-anchor={anchor}>{children}</div>
);

export function DetailChartReadout({ value, onPeriodTap, onPeriodLongPress }: { value?: string; onPeriodTap?: () => void; onPeriodLongPress?: () => void }) {
  const latestLongPress = useRef(onPeriodLongPress);
  latestLongPress.current = onPeriodLongPress;
  const gesture = useRef<ReturnType<typeof longPress>>();
  if (!gesture.current) gesture.current = longPress(() => latestLongPress.current?.());
  useEffect(() => () => gesture.current?.cancel(), []);
  if (!value) return null;
  const parts = value.split(/\s*·\s*/);
  return <>
    {parts.map((part, index) => <Fragment key={`${index}-${part}`}>
      {index > 0 && <span className="detail-chart-readout-separator">·</span>}
      {index === 0 && onPeriodTap
        ? <button type="button" className="detail-chart-readout-period detail-chart-readout-period-button"
          aria-label={`Mở tổng kết ${part}${onPeriodLongPress ? (MAC_DESKTOP ? "; chuột phải để chọn tháng" : "; nhấn giữ để chọn tháng") : ""}`}
          aria-haspopup="dialog"
          onPointerDown={event => { if (!event.isPrimary || event.button !== 0 || MAC_DESKTOP || !onPeriodLongPress) { gesture.current!.cancel(); return; } gesture.current!.start(event.clientX, event.clientY); }}
          onPointerMove={event => gesture.current!.move(event.clientX, event.clientY)}
          onPointerUp={() => gesture.current!.end()}
          onPointerCancel={() => gesture.current!.cancel()}
          onPointerLeave={() => gesture.current!.cancel()}
          onClick={event => { if (gesture.current!.consumeClick()) { event.preventDefault(); event.stopPropagation(); return; } onPeriodTap(); }}
          onContextMenu={event => { if (!onPeriodLongPress) return; event.preventDefault(); event.stopPropagation(); gesture.current!.blockClick(); onPeriodLongPress(); }}
          onKeyDown={event => { if (onPeriodLongPress && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) { event.preventDefault(); onPeriodLongPress(); } }}
        >{part}</button>
        : <span className={index === 0 ? "detail-chart-readout-period" : index === parts.length - 1 ? "detail-chart-readout-rank" : "detail-chart-readout-value"}>{index === parts.length - 1 ? part.replace(/^hạng (?=#)/i, "") : part}</span>}
    </Fragment>)}
  </>;
}

export function SecLink({ title, link, onTap, onHold }: { title: ReactNode; link: ReactNode; onTap?: () => void; onHold?: () => void }) {
  const holdRef=useRef(onHold);holdRef.current=onHold;
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>holdRef.current?.());
  useEffect(()=>()=>gesture.current?.cancel(),[]);
  return (
    <div className="sec-row">
      <div className="sec">{title}</div>
      <button type="button" className="link link-button" disabled={!onTap}
        title={onHold?'Nhấn để xem Loved playlist; nhấn giữ để xem Top PL yêu thích':undefined}
        onPointerDown={event=>{if(onHold&&event.isPrimary&&event.button===0)gesture.current!.start(event.clientX,event.clientY);}}
        onPointerMove={event=>gesture.current!.move(event.clientX,event.clientY)}
        onPointerUp={()=>gesture.current!.end()}
        onPointerCancel={()=>gesture.current!.cancel()}
        onPointerLeave={()=>gesture.current!.cancel()}
        onContextMenu={event=>{if(onHold){event.preventDefault();gesture.current!.blockClick();onHold();}}}
        onKeyDown={event=>{if(onHold&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();gesture.current!.blockClick();onHold();}}}
        onClick={event=>{if(gesture.current!.consumeClick()){event.preventDefault();return;}onTap?.();}}>{link}</button>
    </div>
  );
}

export function SecSide({ title, side, anchor }: { title: ReactNode; side?: ReactNode; anchor?: string }) {
  return (
    <div className="sec-side" data-anchor={anchor}>
      <div className="sec">{title}</div>
      {side != null && <div className="side">{side}</div>}
    </div>
  );
}

export function ChartCard({ readout, children, style }: { readout?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="card pad chart-surface" style={style}>
      {readout !== undefined && <div className="readout">{readout}</div>}
      {children}
    </div>
  );
}

export function SampleChip({ show, text }: { show?: boolean; text?: string }) {
  if (!show) return null;
  return (
    <div style={{ padding: "10px 16px 0", display: "flex" }}>
      <div className="sample-chip">{text || "Đang hiện dữ liệu đã lưu"}</div>
    </div>
  );
}

export function EmptyState({ title, note, action, iconOnly=false }: { title: string; note: string; action?: { label: string; onTap: () => void }; iconOnly?: boolean }) {
  return (
    <div role={iconOnly ? 'img' : undefined} aria-label={iconOnly ? title : undefined} style={{ padding: "22px 16px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, textAlign: "center", gridColumn: iconOnly ? '1 / -1' : undefined }}>
      <div style={{ width: 36, height: 36, borderRadius: "50%", border: "1.5px dashed var(--text3)" }} />
      {!iconOnly && <div className="title15">{title}</div>}
      {!iconOnly && <div className="sub13 pretty">{note}</div>}
      {action && (
        <button type="button" className="empty-state-action" onClick={action.onTap}>{action.label}</button>
      )}
    </div>
  );
}

export function EndOfPage({ label = "Đã hết trang" }: { label?: string }) {
  return <div className="page-end-marker" role="status" aria-label={label}><span>{label}</span></div>;
}

export const Spin = ({ size = 14 }: { size?: number }) => (
  <div className="spinner sm" style={{ width: size, height: size }} />
);

export function Legend({ items }: { items: { color: string; label: ReactNode }[] }) {
  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 8, fontSize: "var(--type-caption, 11px)", color: "var(--text2)" }}>
      {items.map((it, k) => (
        <div key={k} style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
          <div style={{ flex: "none", width: 8, height: 8, borderRadius: 2, background: it.color }} />
          <div className="ell">{it.label}</div>
        </div>
      ))}
    </div>
  );
}

export function PartRows({ parts }: { parts: Any[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {parts.map((q) => (
        <div key={q.label} style={{ display: "grid", gridTemplateColumns: "112px minmax(0,1fr) 32px", gap: 8, alignItems: "center", fontSize: "var(--type-caption, 12px)", color: "var(--text2)" }}>
          <div>{q.label}</div>
          {q.bar}
          <div className="num" style={{ textAlign: "right", color: "var(--text)" }}>{q.v}</div>
        </div>
      ))}
    </div>
  );
}

export function LoadingView() {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "64px 20px 32px" }}>
        <div className="spinner" />
        <div style={{ fontSize: 16, fontWeight: 600 }}>Đang đọc dữ liệu…</div>
        <div className="sub13" style={{ textAlign: "center" }}>Đang chuẩn bị số liệu mới nhất.</div>
      </div>
      <div className="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="skel" style={{ height: 10, width: "30%" }} />
        <div className="skel" style={{ height: 36, width: "40%", borderRadius: 8 }} />
        <div className="skel" style={{ height: 10, width: "70%", opacity: 0.6 }} />
      </div>
      <div className="card" style={{ marginTop: 10, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {[1, 2, 3, 4].map((k) => (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="skel" style={{ width: 40, height: 40, borderRadius: 6 }} />
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="skel" style={{ height: 10, width: "75%" }} />
              <div className="skel" style={{ height: 8, width: "45%", opacity: 0.6, borderRadius: 4 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type ToastTone = 'success' | 'error' | 'info';

function inferToastTone(message: string): ToastTone {
  const m = message.trim();
  if (/^(chưa\s+(tải|tạo|lưu|thực hiện|thêm|xoá|xóa|mở|phát|điều khiển|đối soát|tìm|có|hỗ trợ)|không thể|không hợp lệ|không thành công|lỗi\b|thất bại|không tìm thấy|không có\b|bị chặn|vượt quá|thiếu\s|chỉ điều khiển|server trả về|hãy thử lại)/i.test(m)) {
    return 'error';
  }
  if (/^(đang phát|đang mở|đã |hoàn tất|xong\b|sao chép|mood\s.*·\s*đang phát)/i.test(m) || /(^|\s)(thành công|hoàn tất|đang phát)/i.test(m)) {
    return 'success';
  }
  if (/(^|\s|;)(chưa\s+(tải|tạo|lưu|thực hiện|thêm|xoá|xóa|mở|phát|điều khiển|đối soát|tìm|có|hỗ trợ)|không thể|không hợp lệ|không thành công|lỗi\b|thất bại|không tìm thấy|không có\b|bị chặn|vượt quá|thiếu\s|hãy thử lại|bị loại khỏi hàng chờ)/i.test(m)) {
    return 'error';
  }
  return 'info';
}

export function ToastBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  if (!message) return null;
  const tone = inferToastTone(message);
  const content = (
    <div className="toast" role={tone === 'error' ? 'alert' : 'status'} aria-live="polite">
      <button
        type="button"
        className={`toast-pill is-${tone}`}
        onClick={onDismiss}
        title="Nhấn để đóng thông báo"
      >
        <span className="toast-icon" aria-hidden="true">
          {tone === 'success' ? (
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="10" cy="10" r="7.5" strokeOpacity="0.45" strokeWidth="1.5" />
              <path d="M6.8 10.2 9 12.4l4.4-4.6" />
            </svg>
          ) : tone === 'error' ? (
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="10" cy="10" r="7.5" strokeOpacity="0.5" strokeWidth="1.5" />
              <path d="M10 6.5v4.2" />
              <circle cx="10" cy="13.5" r="0.8" fill="currentColor" stroke="none" />
            </svg>
          ) : (
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="10" cy="10" r="7.5" strokeOpacity="0.45" strokeWidth="1.5" />
              <path d="M10 9v4.2" />
              <circle cx="10" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
            </svg>
          )}
        </span>
        <span className="toast-text">{message}</span>
      </button>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
