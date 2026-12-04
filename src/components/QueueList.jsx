import {
  DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { restrictToVerticalAxis, restrictToParentElement } from '@dnd-kit/modifiers';
import { CSS } from '@dnd-kit/utilities';
import { formatDuration } from '../lib/youtube.js';
import { GripVertical, ListMusic, Trash2 } from 'lucide-react';

function QueueItem({ item, index, onRemove, removable, disabled }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <li
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`group flex items-center gap-2 rounded-xl border px-2 py-2 select-none touch-manipulation @[20rem]:gap-3
        ${isDragging
          ? 'z-10 cursor-grabbing border-violet-500/60 bg-zinc-800 shadow-xl shadow-violet-900/30'
          : 'cursor-grab border-zinc-800 bg-zinc-900/70 hover:border-zinc-700'}`}
    >
      <GripVertical className="h-4 w-4 shrink-0 text-zinc-600 group-hover:text-zinc-400" />
      <span className="hidden w-5 shrink-0 text-center text-xs tabular-nums text-zinc-500 @[20rem]:block">{index + 1}</span>
      <img
        src={item.thumbnail}
        alt=""
        draggable={false}
        className="h-8 w-14 shrink-0 rounded-md bg-zinc-800 object-cover @[20rem]:h-10 @[20rem]:w-16"
      />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium leading-snug break-words text-zinc-100 [overflow-wrap:anywhere]" title={item.title}>
          {item.title}
        </p>
        <p className="truncate text-xs text-zinc-500">
          {item.mine && (
            <span className="mr-1 rounded bg-violet-500/20 px-1.5 py-px text-[10px] font-semibold text-violet-300">내 곡</span>
          )}
          {item.requestedBy}
          {item.duration > 0 ? ` · ${formatDuration(item.duration)}` : ''}
          {item.author ? ` · ${item.author}` : ''}
        </p>
      </div>
      {removable && (
      <button
        type="button"
        aria-label="대기열에서 삭제"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={() => onRemove(item.id)}
        className="shrink-0 rounded-lg p-1.5 text-zinc-500 transition hover:bg-red-500/10 hover:text-red-400 active:scale-95 @[20rem]:p-2"
      >
        <Trash2 className="h-4 w-4" />
      </button>
      )}
    </li>
  );
}

/** 드래그 앤 드롭(마우스/터치/키보드)으로 순서 변경 가능한 대기열 */
/** canRemove(item): 삭제 버튼 표시 여부 (없으면 모두 표시 = 호스트) */
export default function QueueList({ items, onReorder, onRemove, canRemove = () => true, disabled = false }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // 모바일: 살짝 길게 눌러야 드래그 시작 → 일반 스크롤과 충돌 방지
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (!items.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-zinc-500">
        <ListMusic className="h-8 w-8 text-zinc-700" />
        <p className="text-sm">대기열이 비어 있어요</p>
        <p className="text-xs text-zinc-600">유튜브 링크를 추가해보세요</p>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) onReorder(active.id, over.id);
      }}
    >
      <SortableContext items={items.map((it) => it.id)} strategy={verticalListSortingStrategy}>
        <ul className="@container flex flex-col gap-2">
          {items.map((item, i) => (
            <QueueItem key={item.id} item={item} index={i} onRemove={onRemove} removable={!disabled && canRemove(item)} disabled={disabled} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
