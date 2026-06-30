import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Play, Pause, X, CheckCircle2 } from 'lucide-react';
import { Subtask, Task } from '../types';

interface FocusModeProps {
  task: Task;
  subtask: Subtask;
  onClose: () => void;
  onComplete: () => void;
}

export function FocusMode({ task, subtask, onClose, onComplete }: FocusModeProps) {
  const [timeLeft, setTimeLeft] = useState(subtask.estimated_mins * 60);
  const [isActive, setIsActive] = useState(false);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isActive && timeLeft > 0) {
      interval = setInterval(() => {
        setTimeLeft((prev) => prev - 1);
      }, 1000);
    } else if (timeLeft === 0) {
      setIsActive(false);
      // Automatically notify when timer ends
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Time is up!', {
          body: `You've completed your focus session for: ${subtask.name}`,
        });
      }
    }
    return () => clearInterval(interval);
  }, [isActive, timeLeft, subtask.name]);

  const toggleTimer = () => setIsActive(!isActive);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleComplete = () => {
    onComplete();
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className="fixed inset-0 z-50 bg-[#F3F3F3] flex flex-col items-center justify-center text-black p-6"
    >
      <button 
        onClick={onClose}
        className="absolute top-8 right-8 p-3 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1"
      >
        <X className="w-8 h-8" />
      </button>

      <div className="max-w-3xl w-full text-center space-y-16">
        <div className="space-y-8 flex flex-col items-center">
          <p className="bg-[#B9FF66] text-black font-bold tracking-widest uppercase text-lg inline-block px-4 py-2 border-2 border-black rounded-xl shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]">Focusing on</p>
          <h1 className="text-5xl md:text-6xl font-bold tracking-tight text-black leading-tight bg-white inline-block px-8 py-6 border-4 border-black rounded-[32px] shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
            {subtask.name}
          </h1>
          <p className="text-gray-600 text-xl font-bold bg-white inline-block px-4 py-2 border-2 border-black rounded-lg shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">Part of: {task.name}</p>
        </div>

        <div className="text-[12rem] font-bold tracking-tighter tabular-nums leading-none text-black drop-shadow-[8px_8px_0px_rgba(185,255,102,1)]">
          {formatTime(timeLeft)}
        </div>

        <div className="flex justify-center items-center gap-8">
          <button
            onClick={toggleTimer}
            className={`w-28 h-28 rounded-[40px] flex items-center justify-center transition-all border-4 border-black shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 active:translate-y-1 ${
              isActive 
                ? 'bg-red-400 text-black' 
                : 'bg-white text-black hover:bg-[#B9FF66]'
            }`}
          >
            {isActive ? <Pause className="w-12 h-12" /> : <Play className="w-12 h-12 ml-2" />}
          </button>
          
          <button
            onClick={handleComplete}
            className="group flex items-center gap-4 px-10 py-6 bg-black text-white hover:bg-gray-800 rounded-[32px] font-bold text-2xl transition-all hover:-translate-y-1 active:translate-y-1 shadow-[8px_8px_0px_0px_rgba(185,255,102,1)] hover:shadow-[4px_4px_0px_0px_rgba(185,255,102,1)] border-4 border-black"
          >
            <CheckCircle2 className="w-8 h-8 group-hover:scale-110 transition-transform text-[#B9FF66]" />
            Complete Task
          </button>
        </div>
      </div>
    </motion.div>
  );
}
