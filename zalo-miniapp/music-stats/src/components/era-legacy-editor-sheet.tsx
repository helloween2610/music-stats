import { useEffect, useState } from 'react';
import {
  formatLegacyPeriod,
  resolveEffectiveLegacyEras,
  restoreLegacyDefaults,
  saveLegacyOverride,
  splitLegacyEra,
  undoLegacyEditor,
  validateLegacyRecord,
  type DatePrecision,
  type LegacyEditorStoreState,
  type LegacyEraRecord,
} from '@/lib/era-personal-store';

const SOURCE_LABELS: Record<LegacyEraRecord['sourceKind'], string> = {
  recorded: 'Ghi nhận chi tiết',
  reconstructed: 'Tái dựng (chỉ đọc số lượt)',
  personal_memory: 'Ký ức cá nhân',
};

export function EraLegacyEditorSheet({
  state,
  hasPre2024Data,
  initialEditId,
  onChangeState,
  onClose,
}: {
  state: LegacyEditorStoreState;
  hasPre2024Data: boolean;
  initialEditId?: string | null;
  onChangeState: (next: LegacyEditorStoreState) => void;
  onClose: () => void;
}) {
  const effective = resolveEffectiveLegacyEras(state, hasPre2024Data);
  const initialRec = initialEditId ? effective.find(r => r.legacyId === initialEditId) || null : null;
  const [editing, setEditing] = useState<LegacyEraRecord | null>(initialRec);
  const [splitting, setSplitting] = useState<LegacyEraRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Edit form fields
  const [startVal, setStartVal] = useState(initialRec?.startValue || '');
  const [startPrec, setStartPrec] = useState<DatePrecision>(initialRec?.startPrecision || 'year');
  const [endVal, setEndVal] = useState(initialRec?.endValue || '');
  const [endPrec, setEndPrec] = useState<DatePrecision>(initialRec?.endPrecision || 'year');
  const [headliner, setHeadliner] = useState(initialRec?.headliner || '');
  const [coHeadliner, setCoHeadliner] = useState(initialRec?.coHeadliner || '');
  const [artistsText, setArtistsText] = useState(initialRec ? initialRec.artists.join(', ') : '');
  const [songsText, setSongsText] = useState(
    initialRec ? initialRec.orderedSongs.map(s => `${s.artist} - ${s.title}`).join('\n') : '',
  );

  // Split form fields
  const [splitPoint, setSplitPoint] = useState('2005');
  const [splitFirstText, setSplitFirstText] = useState('');
  const [splitSecondText, setSplitSecondText] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openEdit = (rec: LegacyEraRecord) => {
    setSplitting(null);
    setError(null);
    setEditing(rec);
    setStartVal(rec.startValue);
    setStartPrec(rec.startPrecision);
    setEndVal(rec.endValue);
    setEndPrec(rec.endPrecision);
    setHeadliner(rec.headliner || '');
    setCoHeadliner(rec.coHeadliner || '');
    setArtistsText(rec.artists.join(', '));
    setSongsText(rec.orderedSongs.map(s => `${s.artist} - ${s.title}`).join('\n'));
  };

  const openAdd = () => {
    const fresh: LegacyEraRecord = {
      legacyId: `era-custom-${Date.now().toString(36)}`,
      slot: 'early',
      displayNumberLabel: '',
      startValue: '2005',
      startPrecision: 'year',
      endValue: '2008',
      endPrecision: 'year',
      sourceKind: 'personal_memory',
      artists: [],
      albums: [],
      orderedSongs: [],
      displayOrder: 25,
      revision: 0,
      updatedAt: 0,
    };
    openEdit(fresh);
  };

  const openSplit = (rec: LegacyEraRecord) => {
    setEditing(null);
    setError(null);
    setSplitting(rec);
    const mid = Math.round((Number(rec.startValue.slice(0, 4)) + Number(rec.endValue.slice(0, 4))) / 2);
    setSplitPoint(String(Number.isFinite(mid) ? mid : 2005));
    const half = Math.ceil(rec.artists.length / 2);
    setSplitFirstText(rec.artists.slice(0, half).join(', '));
    setSplitSecondText(rec.artists.slice(half).join(', '));
  };

  const handleSaveEdit = () => {
    if (!editing) return;
    const artists = artistsText
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const orderedSongs = songsText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const idx = line.indexOf(' - ');
        if (idx > 0) {
          return { artist: line.slice(0, idx).trim(), title: line.slice(idx + 3).trim() };
        }
        return { artist: headliner || artists[0] || '', title: line };
      });

    const candidate: LegacyEraRecord = {
      ...editing,
      startValue: startVal.trim(),
      startPrecision: startPrec,
      endValue: endVal.trim(),
      endPrecision: endPrec,
      headliner: headliner.trim() || undefined,
      coHeadliner: coHeadliner.trim() || undefined,
      artists,
      orderedSongs,
      slot: Number(startVal.slice(0, 4)) < 2020 ? 'early' : editing.slot === 'tracked' ? 'tracked' : 'mid',
    };

    const err = validateLegacyRecord(candidate);
    if (err) {
      setError(err);
      return;
    }

    onChangeState(saveLegacyOverride(state, candidate));
    setEditing(null);
    setError(null);
  };

  const handleConfirmSplit = () => {
    if (!splitting) return;
    const first = splitFirstText.split(',').map(s => s.trim()).filter(Boolean);
    const second = splitSecondText.split(',').map(s => s.trim()).filter(Boolean);
    if (!first.length || !second.length) {
      setError('Cần có ít nhất 1 nghệ sĩ ở mỗi nửa khi tách giai đoạn.');
      return;
    }
    onChangeState(splitLegacyEra(state, splitting, splitPoint.trim(), 'year', first, second));
    setSplitting(null);
    setError(null);
  };

  return (
    <div className="era-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Biên tập lịch sử Legacy" onClick={onClose}>
      <div className="era-sheet is-wide" onClick={e => e.stopPropagation()}>
        <div className="era-sheet-head">
          <div className="era-sheet-title-wrap">
            <span className="era-sheet-kicker">Biên tập lịch sử cá nhân</span>
            <h3 className="era-sheet-title">Giai đoạn Legacy (#1–#6)</h3>
          </div>
          <button type="button" className="era-sheet-close" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <div className="eras-detail-tabs" style={{ marginBottom: 0 }}>
          <div className="eras-detail-tab-group">
            <button type="button" className="eras-replay-pill" onClick={openAdd}>
              + Thêm giai đoạn
            </button>
            {state.history.length > 0 && (
              <button type="button" className="eras-more-btn" onClick={() => onChangeState(undoLegacyEditor(state))}>
                Hoàn tác
              </button>
            )}
          </div>
          {state.overrides.length > 0 && (
            <button
              type="button"
              className="eras-more-btn"
              onClick={() => onChangeState(restoreLegacyDefaults(state))}
            >
              Khôi phục mặc định
            </button>
          )}
        </div>

        <div className="era-sheet-body">
          {error && <div className="era-form-error">{error}</div>}

          {editing ? (
            <div className="era-memory-form">
              <div className="era-transition-meta-row">
                <strong>{editing.displayNumberLabel ? `Sửa ${editing.displayNumberLabel}` : 'Thêm giai đoạn mới'}</strong>
                <span className="era-phase-pill">{SOURCE_LABELS[editing.sourceKind]}</span>
              </div>
              {editing.plays !== undefined && (
                <div className="t3" style={{ fontSize: '11px' }}>
                  Số liệu tái dựng ({editing.plays}x · ~{editing.hoursLabel}) ở chế độ chỉ đọc và không thay đổi khi sửa ngày.
                </div>
              )}
              <div className="era-form-2col">
                <label className="era-field">
                  <span className="lbl">Bắt đầu (YYYY / YYYY-MM / YYYY-MM-DD)</span>
                  <input type="text" value={startVal} onChange={e => setStartVal(e.target.value)} />
                  <select value={startPrec} onChange={e => setStartPrec(e.target.value as DatePrecision)}>
                    <option value="year">Độ chính xác: Năm</option>
                    <option value="month">Độ chính xác: Tháng</option>
                    <option value="day">Độ chính xác: Ngày</option>
                  </select>
                </label>
                <label className="era-field">
                  <span className="lbl">Kết thúc</span>
                  <input type="text" value={endVal} onChange={e => setEndVal(e.target.value)} />
                  <select value={endPrec} onChange={e => setEndPrec(e.target.value as DatePrecision)}>
                    <option value="year">Độ chính xác: Năm</option>
                    <option value="month">Độ chính xác: Tháng</option>
                    <option value="day">Độ chính xác: Ngày</option>
                  </select>
                </label>
              </div>
              <div className="era-form-2col">
                <label className="era-field">
                  <span className="lbl">Headliner (tùy chọn)</span>
                  <input type="text" value={headliner} placeholder="Để trống nếu là nhóm nghệ sĩ" onChange={e => setHeadliner(e.target.value)} />
                </label>
                <label className="era-field">
                  <span className="lbl">Đồng dẫn dắt (tùy chọn)</span>
                  <input type="text" value={coHeadliner} onChange={e => setCoHeadliner(e.target.value)} />
                </label>
              </div>
              <label className="era-field">
                <span className="lbl">Danh sách nghệ sĩ (ngăn cách bằng dấu phẩy, hỗ trợ chip thủ công)</span>
                <textarea rows={2} value={artistsText} onChange={e => setArtistsText(e.target.value)} />
              </label>
              <label className="era-field">
                <span className="lbl">Bài hát đại diện có thứ tự cho Hành trình (mỗi dòng: Nghệ sĩ - Tên bài)</span>
                <textarea rows={3} value={songsText} placeholder="Stratovarius - Black Diamond&#10;Helloween - Forever and One" onChange={e => setSongsText(e.target.value)} />
              </label>
              <div className="era-memory-actions">
                <button type="button" className="eras-replay-pill" onClick={handleSaveEdit}>Lưu thay đổi</button>
                <button type="button" className="eras-more-btn" onClick={() => { setEditing(null); setError(null); }}>Hủy</button>
              </div>
            </div>
          ) : splitting ? (
            <div className="era-memory-form">
              <strong>Tách {splitting.displayNumberLabel || 'giai đoạn'} thành hai phần ({splitting.displayNumberLabel}a &amp; {splitting.displayNumberLabel}b)</strong>
              <span className="t3" style={{ fontSize: '11px' }}>
                Số thứ tự các Era tự động từ #7 trở đi được giữ nguyên không đổi.
              </span>
              <label className="era-field">
                <span className="lbl">Mốc năm tách (VD: 2005)</span>
                <input type="text" value={splitPoint} onChange={e => setSplitPoint(e.target.value)} />
              </label>
              <label className="era-field">
                <span className="lbl">Nghệ sĩ phần đầu ({splitting.startValue}–{splitPoint})</span>
                <textarea rows={2} value={splitFirstText} onChange={e => setSplitFirstText(e.target.value)} />
              </label>
              <label className="era-field">
                <span className="lbl">Nghệ sĩ phần sau ({splitPoint}–{splitting.endValue})</span>
                <textarea rows={2} value={splitSecondText} onChange={e => setSplitSecondText(e.target.value)} />
              </label>
              <div className="era-memory-actions">
                <button type="button" className="eras-replay-pill" onClick={handleConfirmSplit}>Xác nhận tách</button>
                <button type="button" className="eras-more-btn" onClick={() => { setSplitting(null); setError(null); }}>Hủy</button>
              </div>
            </div>
          ) : (
            <div className="era-loyalty-list">
              {effective.map(rec => (
                <div key={rec.legacyId} className="era-loyalty-card">
                  <div className="era-loyalty-head">
                    <div className="era-loyalty-copy">
                      <strong>
                        {rec.displayNumberLabel ? `${rec.displayNumberLabel} ` : ''}
                        {rec.headliner
                          ? `${rec.headliner}${rec.coHeadliner ? ` & ${rec.coHeadliner}` : ''}`
                          : formatLegacyPeriod(rec)}
                      </strong>
                      <span className="t3 num">
                        {formatLegacyPeriod(rec)} · {SOURCE_LABELS[rec.sourceKind]}
                        {rec.plays ? ` · ${rec.plays}x` : ''}
                        {rec.orderedSongs.length > 0 ? ` · ${rec.orderedSongs.length} bài đại diện` : ''}
                      </span>
                    </div>
                    <div className="era-memory-actions">
                      <button type="button" className="eras-more-btn" onClick={() => openEdit(rec)}>Sửa</button>
                      {!rec.headliner && rec.artists.length >= 2 && (
                        <button type="button" className="eras-more-btn" onClick={() => openSplit(rec)}>Tách</button>
                      )}
                      <button
                        type="button"
                        className="eras-more-btn"
                        onClick={() => onChangeState(saveLegacyOverride(state, { ...rec, hidden: true }))}
                      >
                        Ẩn
                      </button>
                    </div>
                  </div>
                  <div className="t3" style={{ fontSize: '11.5px' }}>
                    {rec.artists.join(' · ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
