import React from 'react';
import { X, ListMusic, ArrowUp, ArrowDown, Trash2, GripVertical } from 'lucide-react';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useAppStore } from '../../context/useAppStore';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';
import { EqualizerBars } from '../../components/ui/EqualizerBars';
import { EmptyState } from '../../components/ui/Screen';

export function QueueDrawer() {
  const open = usePlayerStore(s => s.isQueueOpen);
  const toggle = usePlayerStore(s => s.toggleQueue);
  const song = usePlayerStore(s => s.currentSong);
  const playing = usePlayerStore(s => s.isPlaying);
  const queue = usePlayerStore(s => s.queue);
  const queueIndex = usePlayerStore(s => s.queueIndex);
  const play = usePlayerStore(s => s.setQueue);
  const remove = usePlayerStore(s => s.removeQueueItem);
  const move = usePlayerStore(s => s.moveQueueItem);
  const openDialog = useAppStore(s => s.openDialog);
  const ref = useOverlayFocus(open, () => toggle(false));

  if (!open) return null;

  return (
    <div ref={ref} role="dialog" aria-label="Hàng đợi phát nhạc" tabIndex={-1} className="player-drawer fixed top-0 right-0 z-40 bg-sonara-surface flex flex-col">
      <div className="flex items-center gap-3 p-4 border-b border-sonara-border shrink-0">
        <ListMusic size={18} strokeWidth={1.5} className="text-[#E5383B]" />
        <h2 className="font-bold text-[16px] flex-1">Hàng đợi phát nhạc</h2>
        <button type="button" className="ui-icon-button" aria-label="Đóng hàng đợi" onClick={() => toggle(false)}>
          <X size={18} strokeWidth={1.5} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-5">
        {song && (
          <div className="space-y-2">
            <p className="ui-eyebrow mb-0">Đang phát</p>
            <div className="flex items-center gap-3 p-2.5 rounded-[10px] border border-sonara-border bg-sonara-elevated">
              <img src={song.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-10 h-10 rounded-[6px] object-cover shrink-0" />
              <div className="min-w-0 flex-1">
                <h3 className="text-[13px] font-semibold truncate">{song.title}</h3>
                <p className="text-[12px] text-sonara-secondary truncate">{song.artist}</p>
              </div>
              <EqualizerBars isPlaying={playing} />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Tiếp theo</h3>
            <button type="button" className="ui-text-link text-[12px]" disabled={queue.length <= 1} onClick={() => openDialog('clear-queue')}>
              Xóa hàng đợi
            </button>
          </div>
          <p className="text-[12px] text-sonara-subtext">Kéo thả hoặc dùng nút mũi tên để sắp xếp.</p>

          {queue.length <= 1 ? (
            <EmptyState title="Chưa có bài xếp chờ" description="Nhấn nút … cạnh bài hát và chọn Thêm vào hàng đợi." />
          ) : (
            <div className="divide-y divide-sonara-border">
              {queue.map((item, index) => index === queueIndex ? null : (
                <div
                  className="flex items-center gap-2 py-2"
                  key={`${item.id}-${index}`}
                  draggable
                  onDragStart={e => e.dataTransfer.setData('text/plain', String(index))}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    e.preventDefault();
                    const value = e.dataTransfer.getData('text/plain');
                    if (/^\d+$/.test(value)) move(Number(value), index);
                  }}
                >
                  <GripVertical size={14} className="text-sonara-subtext shrink-0 cursor-grab" />
                  <button type="button" onClick={() => play(queue, index)} className="flex items-center gap-2.5 flex-1 min-w-0 text-left">
                    <img src={item.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-9 h-9 rounded-[6px] object-cover shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{item.title}</p>
                      <p className="truncate text-[11px] text-sonara-secondary">{item.artist}</p>
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5">
                    <button type="button" className="p-1.5 text-sonara-secondary hover:text-sonara-text" disabled={index === 0} aria-label={`Chuyển ${item.title} lên`} onClick={() => move(index, index - 1)}>
                      <ArrowUp size={13} />
                    </button>
                    <button type="button" className="p-1.5 text-sonara-secondary hover:text-sonara-text" disabled={index === queue.length - 1} aria-label={`Chuyển ${item.title} xuống`} onClick={() => move(index, index + 1)}>
                      <ArrowDown size={13} />
                    </button>
                    <button type="button" className="p-1.5 text-sonara-secondary hover:text-sonara-error" aria-label={`Xóa ${item.title}`} onClick={() => remove(index)}>
                      <Trash2 size={13} />
                    </button>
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
