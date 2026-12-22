import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import Avatar from './Avatar';
import { CARD_H, CARD_W, type MemberNodeData } from '../layout';
import { lifeSpan } from '../utils';

const skin = {
  male: 'bg-sky-50 border-sky-300',
  female: 'bg-rose-50 border-rose-300',
  other: 'bg-amber-50 border-amber-300',
};
const hidden = { opacity: 0, pointerEvents: 'none' as const, width: 1, height: 1, minWidth: 1, minHeight: 1 };

function MemberNode({ data }: NodeProps) {
  const { member: m, selected, highlight } = data as MemberNodeData;
  const dead = !!m.death;
  return (
    <div
      style={{ width: CARD_W, height: CARD_H }}
      className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 px-3 shadow-sm transition ${skin[m.gender]} ${
        dead ? 'opacity-80 saturate-50' : ''
      } ${selected ? 'ring-4 ring-orange-400/70' : ''} ${highlight ? 'animate-pulse ring-4 ring-yellow-400' : ''} hover:shadow-md`}
    >
      <Handle type="target" position={Position.Top} id="t" style={hidden} />
      <Handle type="target" position={Position.Left} id="l" style={hidden} />
      <Handle type="source" position={Position.Right} id="r" style={hidden} />
      <Handle type="source" position={Position.Bottom} id="b" style={hidden} />
      <Handle type="target" position={Position.Bottom} id="tb" style={hidden} />
      <Avatar m={m} size={48} />
      <div className="min-w-0">
        <div className="truncate text-base font-semibold text-stone-800">{m.name}</div>
        <div className="truncate text-xs text-stone-500">{lifeSpan(m) || '\u00a0'}</div>
      </div>
      {dead && <span className="absolute right-2 top-1 text-xs text-stone-400">†</span>}
    </div>
  );
}

export const MemberNodeView = memo(MemberNode);

export const JunctionNode = memo(function JunctionNode({ data }: NodeProps) {
  return (
    <div className="h-2 w-2 rounded-full" style={{ background: (data as { color?: string }).color ?? '#a8a29e' }}>
      <Handle type="target" position={Position.Top} id="t" style={hidden} />
      <Handle type="source" position={Position.Bottom} id="b" style={hidden} />
    </div>
  );
});
