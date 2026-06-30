import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bot, X, Mic, Send, MapPin, BrainCircuit, MicOff, MessageSquare } from 'lucide-react';
import ReactMarkdown from 'react-markdown';

import { Task } from '../types';

interface Message {
  role: 'user' | 'model';
  parts: { text: string }[];
}

export function Chatbot({ tasks }: { tasks?: Task[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<'text' | 'voice'>('text');
  const [messages, setMessages] = useState<Message[]>([
    { role: 'model', parts: [{ text: 'Hello! I am TaskPilot Assistant. How can I help you be more productive today?' }] }
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [useMaps, setUseMaps] = useState(false);
  const [isListening, setIsListening] = useState(false);

  // Live API refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  const handleSendText = async () => {
    if (!input.trim()) return;
    
    const userMsg: Message = { role: 'user', parts: [{ text: input }] };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setIsLoading(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: newMessages, useMaps, tasks: tasks || [] })
      });
      const data = await res.json();
      setMessages([...newMessages, { role: 'model', parts: [{ text: data.text }] }]);
    } catch (e) {
      console.error(e);
      setMessages([...newMessages, { role: 'model', parts: [{ text: 'Sorry, I encountered an error.' }] }]);
    } finally {
      setIsLoading(false);
    }
  };

  const pcmToBase64 = (pcmData: Float32Array) => {
    const buffer = new ArrayBuffer(pcmData.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < pcmData.length; i++) {
      let s = Math.max(-1, Math.min(1, pcmData[i]));
      s = s < 0 ? s * 0x8000 : s * 0x7FFF;
      view.setInt16(i * 2, s, true);
    }
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  };

  const playAudioChunk = (ctx: AudioContext, base64: string) => {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const int16Array = new Int16Array(bytes.buffer);
    const float32Array = new Float32Array(int16Array.length);
    for (let i = 0; i < int16Array.length; i++) {
      float32Array[i] = int16Array[i] / 32768.0;
    }
    
    const audioBuffer = ctx.createBuffer(1, float32Array.length, 24000);
    audioBuffer.getChannelData(0).set(float32Array);
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);
    
    if (nextStartTimeRef.current < ctx.currentTime) {
      nextStartTimeRef.current = ctx.currentTime;
    }
    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += audioBuffer.duration;
  };

  const startVoice = async () => {
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/live`);
      wsRef.current = ws;
      
      ws.onopen = () => {
        ws.send(JSON.stringify({ setup: { tasks: tasks || [] } }));
      };

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputCtx;
      outputAudioCtxRef.current = outputCtx;
      nextStartTimeRef.current = 0;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(inputCtx.destination);

      processor.onaudioprocess = (e) => {
        if (ws.readyState === WebSocket.OPEN) {
          const base64 = pcmToBase64(e.inputBuffer.getChannelData(0));
          ws.send(JSON.stringify({ audio: base64 }));
        }
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.audio) {
          playAudioChunk(outputCtx, msg.audio);
        }
        if (msg.interrupted) {
          nextStartTimeRef.current = 0;
        }
      };

      setIsListening(true);
    } catch (e) {
      console.error('Voice error:', e);
      alert('Could not start voice session.');
    }
  };

  const stopVoice = () => {
    if (processorRef.current && inputAudioCtxRef.current) {
      processorRef.current.disconnect();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
    }
    if (wsRef.current) {
      wsRef.current.close();
    }
    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      inputAudioCtxRef.current.close();
    }
    if (outputAudioCtxRef.current && outputAudioCtxRef.current.state !== 'closed') {
      outputAudioCtxRef.current.close();
    }
    setIsListening(false);
  };

  useEffect(() => {
    if (mode === 'text' && isListening) {
      stopVoice();
    }
    return () => {
      stopVoice();
    };
  }, [mode]);

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-6 right-6 bg-[#B9FF66] text-black border-2 border-black p-4 rounded-full shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all hover:-translate-y-1 z-40"
      >
        <Bot className="w-6 h-6" />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-24 right-6 w-96 bg-white rounded-[32px] shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-2 border-black overflow-hidden flex flex-col z-50 h-[600px] max-h-[80vh]"
          >
            {/* Header */}
            <div className="bg-black text-white p-4 flex justify-between items-center border-b-2 border-black">
              <div className="flex items-center gap-3">
                <Bot className="w-6 h-6 text-[#B9FF66]" />
                <h3 className="font-bold text-lg tracking-tight">AI Copilot</h3>
              </div>
              <button onClick={() => setIsOpen(false)} className="text-gray-400 hover:text-[#B9FF66] transition-colors">
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Mode Switcher */}
            <div className="flex bg-[#F3F3F3] p-1.5 m-4 rounded-[20px] border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
              <button
                onClick={() => setMode('text')}
                className={`flex-1 py-2 text-sm font-bold rounded-[16px] flex items-center justify-center gap-2 transition-all ${mode === 'text' ? 'bg-[#B9FF66] border-2 border-black text-black shadow-sm' : 'text-gray-500 hover:text-black border-2 border-transparent'}`}
              >
                <MessageSquare className="w-4 h-4" /> Text Chat
              </button>
              <button
                onClick={() => setMode('voice')}
                className={`flex-1 py-2 text-sm font-bold rounded-[16px] flex items-center justify-center gap-2 transition-all ${mode === 'voice' ? 'bg-[#B9FF66] border-2 border-black text-black shadow-sm' : 'text-gray-500 hover:text-black border-2 border-transparent'}`}
              >
                <Mic className="w-4 h-4" /> Live Voice
              </button>
            </div>

            {/* Content Area */}
            {mode === 'text' ? (
              <>
                <div className="px-4 pb-2 flex gap-2">
                  <button
                    onClick={() => setUseMaps(!useMaps)}
                    className={`text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1 border-2 transition-colors shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] ${useMaps ? 'bg-[#B9FF66] border-black text-black' : 'bg-white border-black text-black hover:bg-gray-100'}`}
                  >
                    <MapPin className="w-3 h-3" />
                    Maps Data
                  </button>
                  {!useMaps && (
                    <span className="text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1 border-2 border-black bg-black text-white shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                      <BrainCircuit className="w-3 h-3 text-[#B9FF66]" />
                      High Thinking
                    </span>
                  )}
                </div>
                
                <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-white">
                  {messages.map((msg, i) => (
                    <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-[20px] px-5 py-4 text-sm font-medium border-2 border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] ${msg.role === 'user' ? 'bg-[#B9FF66] text-black rounded-tr-sm' : 'bg-[#F3F3F3] text-black rounded-tl-sm'}`}>
                        {msg.role === 'model' ? (
                          <div className="markdown-body prose prose-sm max-w-none prose-p:text-black prose-headings:text-black">
                            <ReactMarkdown>{msg.parts[0].text}</ReactMarkdown>
                          </div>
                        ) : (
                          msg.parts[0].text
                        )}
                      </div>
                    </div>
                  ))}
                  {isLoading && (
                    <div className="flex justify-start">
                      <div className="bg-white border border-slate-200 text-slate-500 px-4 py-3 rounded-2xl text-sm shadow-sm flex gap-1">
                        <span className="animate-bounce">.</span><span className="animate-bounce delay-75">.</span><span className="animate-bounce delay-150">.</span>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <div className="p-4 bg-[#F3F3F3] border-t-2 border-black">
                  <div className="relative">
                    <input
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSendText()}
                      placeholder="Ask anything..."
                      className="w-full bg-white border-2 border-black rounded-[20px] py-3 pl-4 pr-12 text-sm font-medium focus:outline-none shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] focus:shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] transition-all"
                    />
                    <button
                      onClick={handleSendText}
                      disabled={!input.trim() || isLoading}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-black text-[#B9FF66] rounded-xl disabled:opacity-50 hover:bg-gray-800 transition-colors border-2 border-transparent hover:border-[#B9FF66]"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center bg-white p-8 text-center border-t-2 border-black">
                <div className="mb-8 relative">
                  <div className={`absolute inset-0 bg-[#B9FF66] rounded-full blur-xl transition-opacity duration-700 ${isListening ? 'opacity-50 animate-pulse' : 'opacity-0'}`}></div>
                  <button
                    onClick={isListening ? stopVoice : startVoice}
                    className={`relative w-28 h-28 rounded-[40px] flex items-center justify-center text-black border-2 border-black shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] hover:shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] transition-all hover:-translate-y-1 active:translate-y-1 ${isListening ? 'bg-red-400 text-black' : 'bg-[#B9FF66] text-black'}`}
                  >
                    {isListening ? <MicOff className="w-12 h-12" /> : <Mic className="w-12 h-12" />}
                  </button>
                </div>
                <h4 className="font-bold text-black text-xl mb-2">
                  {isListening ? 'Listening...' : 'Tap to Start'}
                </h4>
                <p className="text-gray-600 text-sm font-medium">
                  {isListening ? 'Speak naturally. The assistant will respond in real-time.' : 'Start a fluid voice conversation with your AI assistant.'}
                </p>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
