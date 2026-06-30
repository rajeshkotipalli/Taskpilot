import React, { useMemo } from 'react';
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Task } from '../types';

interface DependencyGraphProps {
  tasks: Task[];
}

export const DependencyGraph: React.FC<DependencyGraphProps> = ({ tasks }) => {
  const initialNodes = useMemo(() => {
    return tasks.map((t, index) => ({
      id: t.id.toString(),
      position: { x: (index % 3) * 250 + 50, y: Math.floor(index / 3) * 150 + 50 },
      data: { 
        label: (
          <div className="p-2 border-2 border-black rounded-lg bg-white shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
            <div className="font-bold text-sm truncate max-w-[150px]">{t.name}</div>
            <div className="text-xs text-gray-500 mt-1">{t.status} | {t.completion_pct}%</div>
          </div>
        )
      },
      style: {
        background: t.status === 'crisis' ? '#f87171' : t.status === 'at-risk' ? '#B9FF66' : '#fff',
        border: 'none',
        borderRadius: '8px',
        padding: 0,
      }
    }));
  }, [tasks]);

  const initialEdges = useMemo(() => {
    const edges: any[] = [];
    tasks.forEach(t => {
      if (t.dependencies && t.dependencies.length > 0) {
        t.dependencies.forEach(depId => {
          edges.push({
            id: `e${depId}-${t.id}`,
            source: depId.toString(),
            target: t.id.toString(),
            animated: true,
            style: { stroke: '#000', strokeWidth: 2 }
          });
        });
      }
    });
    return edges;
  }, [tasks]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  React.useEffect(() => {
    setNodes(initialNodes);
    setEdges(initialEdges);
  }, [initialNodes, initialEdges, setNodes, setEdges]);

  return (
    <div style={{ width: '100%', height: '400px' }} className="border-4 border-black rounded-[24px] overflow-hidden bg-gray-50">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        fitView
      >
        <Controls />
        <MiniMap />
        <Background gap={12} size={1} />
      </ReactFlow>
    </div>
  );
};
