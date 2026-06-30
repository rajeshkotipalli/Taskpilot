/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState, FormEvent, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Calendar, CheckCircle2, Clock, Mail, Plane, Plus, Search, LogOut, Trash2, Mic, Paperclip, Bell, BellRing, BarChart3, Sparkles, X, Activity, Camera } from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip } from 'recharts';
import Markdown from 'react-markdown';
import confetti from 'canvas-confetti';
import { DependencyGraph } from './components/DependencyGraph';
import { Task } from './types';
import { startPhoneAuth, verifyPhoneCode, connectGoogleAccount, initAuth, logout, getAccessToken } from './auth';
import { User } from 'firebase/auth';
import { Chatbot } from './components/Chatbot';
import { FocusMode } from './components/FocusMode';

// Add type for SpeechRecognition
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [input, setInput] = useState('');
  const [fileUrl, setFileUrl] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [showDailyBrief, setShowDailyBrief] = useState(false);
  const [recoveryPlan, setRecoveryPlan] = useState('');
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [globalAutomationEnabled, setGlobalAutomationEnabled] = useState(false);
  const [toasts, setToasts] = useState<{id: number, title: string, body: string}[]>([]);
  const [focusSubtask, setFocusSubtask] = useState<{ taskId: number, subtaskId: number } | null>(null);
  const [submissionResult, setSubmissionResult] = useState<{title: string, msg: string} | null>(null);
  const [emailDraft, setEmailDraft] = useState<{subject: string, body: string, recipient: string} | null>(null);
  const [emailRemindersEnabled, setEmailRemindersEnabled] = useState(false);
  const [isSendingReminder, setIsSendingReminder] = useState(false);
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [activityLogs, setActivityLogs] = useState<{id: number, timestamp: string, type: 'success' | 'error' | 'info', message: string, details?: string}[]>([]);
  const [userProfile, setUserProfile] = useState<any>(() => {
    const saved = localStorage.getItem('taskpilot_profile');
    return saved ? JSON.parse(saved) : { phone: '', email: '', status: '', companyName: '', companyRole: '', collegeName: '', rollNo: '' };
  });
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showPhoneLogin, setShowPhoneLogin] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [verificationSent, setVerificationSent] = useState(false);

  const addLog = (type: 'success' | 'error' | 'info', message: string, details?: string) => {
    setActivityLogs(prev => [{
      id: Date.now() + Math.random(),
      timestamp: new Date().toLocaleTimeString(),
      type,
      message,
      details
    }, ...prev].slice(0, 100));
  };

  const showToast = (title: string, body: string) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, title, body }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
    
    if (notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body });
        addLog('success', `Browser notification sent: ${title}`);
      } catch (e: any) {
        console.error('Notification failed', e);
        addLog('error', `Browser notification failed: ${title}`, e.message);
      }
    } else {
      addLog('info', `In-app toast shown (notifications disabled/denied): ${title}`);
    }
  };

  useEffect(() => {
    localStorage.setItem('taskpilot_profile', JSON.stringify(userProfile));
  }, [userProfile]);

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'granted') {
      setNotificationsEnabled(true);
    }
  }, []);

  useEffect(() => {
    if (tasks.length === 0) return;
    
    const checkNotifications = () => {
      const now = new Date().getTime();
      tasks.forEach(task => {
        if (task.completion_pct >= 100) return;
        const deadline = new Date(task.deadline).getTime();
        const timeLeft = deadline - now;
        
        // Notifier: < 24h (86400000ms) and < 6h (21600000ms)
        if (timeLeft > 0 && timeLeft <= 86400000) {
          const hoursLeft = Math.round(timeLeft / 3600000);
          // If task is in crisis (<20% done and <6h left) or at-risk (<50% done and <24h left), send more frequent alerts
          const isCrisis = timeLeft <= 21600000 && task.completion_pct < 20;
          const isAtRisk = timeLeft <= 86400000 && task.completion_pct < 50;
          
          let alertInterval = isCrisis ? 2 : (isAtRisk ? 6 : 12);
          const currentHourKey = Math.floor(now / (alertInterval * 3600000));
          const key = `notified_${task.id}_${currentHourKey}`;
          
          if (!localStorage.getItem(key)) {
            showToast(`TaskPilot Alert: ${task.name}`, `Due in ${hoursLeft} hours.\nSubmit Date: ${new Date(task.deadline).toLocaleString()}\nProgress: ${task.completion_pct}%\nSeverity: ${isCrisis ? 'CRITICAL' : (isAtRisk ? 'High' : 'Normal')}`);
            localStorage.setItem(key, 'true');
          }
        }
      });
    };

    checkNotifications(); // Check immediately on tasks change
    const interval = setInterval(checkNotifications, 60000);
    return () => clearInterval(interval);
  }, [tasks, notificationsEnabled]);

  const requestNotificationPermission = async () => {
    if (!('Notification' in window)) {
      alert('This browser does not support desktop notifications');
      addLog('error', 'Browser does not support notifications');
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      setNotificationsEnabled(true);
      addLog('success', 'Notification permission granted');
      showToast('TaskPilot Notifications Enabled', 'You will now receive alerts for imminent deadlines.');
    } else {
      addLog('error', `Notification permission denied: ${permission}`);
    }
  };

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setNeedsAuth(false);
        setUser(user);
        fetchTasks();
      },
      () => {
        setNeedsAuth(true);
        setUser(null);
        setTasks([]);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let interval: any;
    if (globalAutomationEnabled) {
      // initial run
      if (!isAgentRunning) {
        runCrisisAgent();
      }
      // loop
      interval = setInterval(() => {
        if (!isAgentRunning) {
          runCrisisAgent();
        }
      }, 60000); // 60 seconds
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [globalAutomationEnabled]); // we exclude isAgentRunning to avoid restarting interval, runCrisisAgent is a closure that gets latest due to React semantics? No, runCrisisAgent uses setIsAgentRunning. Let's just pass `globalAutomationEnabled`.

  const sendHourlyReminder = async () => {
    if (isSendingReminder) return;
    setIsSendingReminder(true);
    try {
      const token = getAccessToken();
      const res = await fetch('/api/hourly-reminder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` })
        },
        body: JSON.stringify({
          localTime: new Date().toString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone 
        })
      });
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Failed to send hourly reminder: ${errorText}`);
      }
      const data = await res.json();
      
      addLog('success', 'Hourly reminder email sent successfully', data.subject);
      showToast('Hourly Reminder Generated', data.subject);

      // Web Notification Fallback
      if ('Notification' in window) {
        if (Notification.permission === 'granted') {
          new Notification(data.subject, { body: data.message || 'Check your email for the full inspiring reminder!' });
        } else if (Notification.permission !== 'denied') {
          Notification.requestPermission().then(permission => {
            if (permission === 'granted') {
              new Notification(data.subject, { body: data.message || 'Check your email for the full inspiring reminder!' });
            }
          });
        }
      }

      // Play a sound to get user's attention
      try {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(440, audioCtx.currentTime); // A4
        gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
        oscillator.start();
        setTimeout(() => {
          oscillator.stop();
          audioCtx.close();
        }, 1000);
      } catch(err) {
        console.error('Audio play failed', err);
      }

    } catch (e: any) {
      console.error(e);
      addLog('error', 'Failed to send hourly reminder email', e.message);
      showToast('Error', 'Failed to send hourly email reminder');
    } finally {
      setIsSendingReminder(false);
    }
  };

  useEffect(() => {
    let interval: any;
    if (emailRemindersEnabled) {
      interval = setInterval(() => {
        sendHourlyReminder();
      }, 3600000); // 1 hour
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [emailRemindersEnabled]);

  const handleLogin = () => {
    setShowPhoneLogin(true);
  };

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    try {
      await startPhoneAuth(phoneNumber, 'recaptcha-container');
      setVerificationSent(true);
      showToast('Code Sent', 'Please check your phone for the verification code.');
    } catch (error: any) {
      console.error(error);
      showToast('Error', 'Failed to send verification code. Format: +1234567890');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    try {
      const u = await verifyPhoneCode(verificationCode);
      setUser(u);
      setNeedsAuth(false);
      setShowPhoneLogin(false);
      fetchTasks();
      showToast('Success', 'Logged in successfully!');
    } catch (error: any) {
      console.error(error);
      showToast('Error', 'Invalid verification code.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleConnectGoogle = async () => {
    try {
      const result = await connectGoogleAccount();
      if (result) {
        showToast('Success', 'Google account connected!');
      }
    } catch (error) {
      console.error(error);
      showToast('Error', 'Failed to connect Google account.');
    }
  };

  const fetchTasks = async () => {
    try {
      const token = getAccessToken();
      const res = await fetch('/api/tasks', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Failed to fetch tasks');
      const data = await res.json();
      if (Array.isArray(data)) {
        setTasks(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleScanWorkspace = async () => {
    const token = await getAccessToken();
    if (!token) {
      showToast('Auth Required', 'Please sign in with Google to scan workspace.');
      return;
    }

    setIsProcessing(true);
    addLog('info', 'Scanning Calendar & Gmail for tasks...');
    try {
      const res = await fetch('/api/scan-workspace', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          localTime: new Date().toString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
        })
      });

      if (!res.ok) throw new Error('Failed to scan workspace');
      const data = await res.json();
      if (data.tasks && data.tasks.length > 0) {
        setTasks(prev => [...prev, ...data.tasks]);
        showToast('Workspace Scanned', `Added ${data.tasks.length} tasks from your calendar/emails.`);
        addLog('success', `Scanned workspace and found ${data.tasks.length} tasks.`);
        // sync to server
        for (const t of data.tasks) {
          await fetch('/api/tasks/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(t)
          });
        }
      } else {
        showToast('Workspace Scanned', 'No new tasks found in recent emails or calendar events.');
      }
    } catch (err: any) {
      console.error(err);
      showToast('Scan Error', 'Could not scan workspace.');
      addLog('error', 'Workspace scan failed', err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFailureForecast = async () => {
    setIsProcessing(true);
    addLog('info', 'Running Failure Forecasting...');
    try {
      const res = await fetch('/api/failure-forecast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!res.ok) throw new Error('Forecast failed');
      const data = await res.json();
      setSubmissionResult({ title: 'Failure Forecast', msg: data.forecast });
      addLog('success', 'Generated failure forecast');
    } catch (err: any) {
      console.error(err);
      showToast('Error', 'Failed to forecast failures');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAAAHelp = async (promptText: string) => {
    if (!promptText.trim()) return;
    setIsProcessing(true);
    try {
      const res = await fetch('/api/aaa-help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptText, userProfile })
      });
      if (!res.ok) throw new Error('AAA help failed');
      const data = await res.json();
      setEmailDraft({ subject: data.subject, body: data.draft, recipient: data.recipient });
    } catch (err: any) {
      console.error(err);
      showToast('Error', 'Failed to get AAA help');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSendEmail = async () => {
    if (!emailDraft) return;
    const token = await getAccessToken();
    if (!token) {
      showToast('Auth Required', 'Please sign in to send email via Gmail.');
      return;
    }
    
    setIsProcessing(true);
    try {
      const res = await fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          to: emailDraft.recipient,
          subject: emailDraft.subject,
          body: emailDraft.body
        })
      });
      if (!res.ok) throw new Error('Failed to send email');
      showToast('Email Sent', 'Your email was successfully sent via Gmail.');
      setEmailDraft(null);
    } catch (e) {
      console.error(e);
      showToast('Error', 'Could not send email.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessing(true);
    addLog('info', `Uploading image for analysis: ${file.name}`);

    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64 = event.target?.result as string;
        try {
          const res = await fetch('/api/extract-tasks-from-image', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {})
            },
            body: JSON.stringify({
              imageBase64: base64,
              localTime: new Date().toString(),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
            })
          });

          if (!res.ok) {
            const errText = await res.text();
            throw new Error(errText || 'Failed to extract tasks');
          }

          const data = await res.json();
          if (data.tasks && data.tasks.length > 0) {
            const newTasksArray: Task[] = [];
            for (const extracted of data.tasks) {
              const newTask: Task = {
                id: Date.now() + Math.random(),
                name: extracted.name,
                deadline: extracted.deadline || '',
                status: 'on-track',
                completion_pct: extracted.completion_pct || 0,
                raw_input: 'Extracted from image',
                subtasks: []
              };
              newTasksArray.push(newTask);
              
              // Push to remote
              await fetch('/api/tasks/sync', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {})
                },
                body: JSON.stringify(newTask)
              });
            }
            setTasks(prev => [...prev, ...newTasksArray]);
            showToast('Tasks Extracted', `Successfully added ${data.tasks.length} task(s) from image.`);
            addLog('success', `Extracted ${data.tasks.length} task(s) from image`, JSON.stringify(data.tasks));
          } else {
            showToast('No Tasks Found', 'Could not detect any actionable tasks in the image.');
            addLog('info', 'No tasks found in the uploaded image.');
          }
        } catch (err: any) {
          console.error('Image analysis error:', err);
          showToast('Analysis Failed', err.message);
          addLog('error', 'Image analysis failed', err.message);
        } finally {
          setIsProcessing(false);
          // reset input
          e.target.value = '';
        }
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      console.error('File read error:', err);
      setIsProcessing(false);
      showToast('Error', 'Failed to read image file');
      addLog('error', 'Failed to read image file', err.message);
      e.target.value = '';
    }
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Your browser does not support Speech Recognition.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    
    recognition.onresult = (event: any) => {
      let finalTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript;
        }
      }
      if (finalTranscript) {
        setInput(prev => (prev ? prev + ' ' + finalTranscript : finalTranscript));
      }
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    
    setIsListening(true);
    recognition.start();
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isProcessing) return;

    setIsProcessing(true);
    try {
      const token = getAccessToken();
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` })
        },
        body: JSON.stringify({ 
          input, 
          file_url: fileUrl,
          localTime: new Date().toString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone 
        }),
      });
      if (!res.ok) throw new Error('Failed to add task');
      const newTask = await res.json();
      if (newTask.id) {
        setTasks((prev) => [...prev, newTask]);
        setInput('');
        setFileUrl('');
        
        // Auto-schedule subtasks
        if (token && newTask.subtasks) {
          for (const st of newTask.subtasks) {
            await fetch('/api/calendar/block', {
              method: 'POST',
              headers: { 
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
              },
              body: JSON.stringify({ subtask: st })
            });
          }
        }
        
        // Automatically run the AI agent to update statuses and send any emails
        setTimeout(() => {
          runCrisisAgent();
        }, 500);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteTask = async (id: number) => {
    try {
      const token = getAccessToken();
      await fetch(`/api/tasks/${id}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setTasks(prev => prev.filter(t => t.id !== id));
    } catch (e) {
      console.error(e);
    }
  };

  const [viewMode, setViewMode] = useState<'list'|'graph'>('list');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleToggleSubtask = async (taskId: number, subtaskId: number) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    const toggledSt = task.subtasks.find(st => st.id === subtaskId);
    if (toggledSt && !toggledSt.completed) {
      confetti({
        particleCount: 80,
        spread: 60,
        origin: { y: 0.7 }
      });
    }

    const newSubtasks = task.subtasks.map(st => 
      st.id === subtaskId ? { ...st, completed: !st.completed } : st
    );
    const completedCount = newSubtasks.filter(st => st.completed).length;
    const completion_pct = Math.round((completedCount / newSubtasks.length) * 100) || 0;

    if (completion_pct === 100 && task.completion_pct < 100) {
      setTimeout(() => {
        confetti({
          particleCount: 200,
          spread: 120,
          origin: { y: 0.5 },
          colors: ['#B9FF66', '#000000', '#ffffff', '#FF5733']
        });
      }, 300);
    }

    const newTask = { 
      ...task, 
      subtasks: newSubtasks, 
      completion_pct,
      ...(completion_pct === 100 ? { completed_at: new Date().toISOString() } : {})
    };
    setTasks(prev => prev.map(t => t.id === taskId ? newTask : t));

    try {
      const token = getAccessToken();
      await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` })
        },
        body: JSON.stringify(newTask)
      });
      // Automatically run agent to re-evaluate crisis levels after a few ms
      setTimeout(() => {
        runCrisisAgent();
      }, 500);
    } catch (e) {
      console.error(e);
    }
  };

  const runCrisisAgent = async () => {
    setIsAgentRunning(true);
    try {
      const token = getAccessToken();
      const res = await fetch('/api/agent/run', { 
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` })
        },
        body: JSON.stringify({
          localTime: new Date().toString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone 
        })
      });
      if (!res.ok) throw new Error('Failed to run agent');
      const data = await res.json();
      
      addLog('info', 'Crisis Agent finished evaluating tasks', data.result?.recovery_plan);

      let updatedTasks = data.tasks || [];
      if (updatedTasks.length > 0) setTasks(updatedTasks);
      if (data.result?.recovery_plan) {
        setRecoveryPlan(data.result.recovery_plan);
      }

      // Proactively resolve crisis tasks if global automation is enabled
      if (globalAutomationEnabled && token) {
        const crisisTasks = updatedTasks.filter((t: any) => t.status === 'crisis' && t.completion_pct < 100);
        for (const ct of crisisTasks) {
          try {
            const subRes = await fetch(`/api/prepare-submission/${ct.id}`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` }
            });
            if (subRes.ok) {
              const subData = await subRes.json();
              if (!subData.error) {
                addLog('success', `Automated submission prepared for: ${ct.name}`);
                showToast('Automated Resolution', `Prepared submission for: ${ct.name}`);
                
                // Update task locally and remote
                const newTask = { ...ct, completion_pct: 100, status: 'on-track' as const, completed_at: new Date().toISOString() };
                updatedTasks = updatedTasks.map((t: any) => t.id === ct.id ? newTask : t);
                setTasks(updatedTasks);
                
                await fetch(`/api/tasks/${ct.id}`, {
                  method: 'PATCH',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                  },
                  body: JSON.stringify(newTask)
                });
              } else {
                addLog('error', `Automated submission failed for: ${ct.name}`, subData.error);
              }
            } else {
              addLog('error', `Automated submission failed for: ${ct.name}`, await subRes.text());
            }
          } catch(err: any) {
            console.error('Auto resolve failed', err);
            addLog('error', `Automated submission failed for: ${ct.name}`, err.message);
          }
        }
      }

    } catch (e: any) {
      console.error(e);
      addLog('error', 'Crisis Agent run failed', e.message);
    } finally {
      setIsAgentRunning(false);
    }
  };

  const handleGetRecommendation = async (task: any) => {
    setIsProcessing(true);
    addLog('info', `Getting recommendations for: ${task.name}`);
    try {
      const res = await fetch('/api/task-recommendation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task })
      });
      if (!res.ok) throw new Error('Recommendation failed');
      const data = await res.json();
      setSubmissionResult({ title: 'Task Solution & Recommendations', msg: data.recommendation });
      addLog('success', 'Generated recommendations');
    } catch (err: any) {
      console.error(err);
      showToast('Error', 'Failed to get recommendations');
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePrepareSubmission = async (taskId: number) => {
    let token = getAccessToken();
    if (!token) {
      try {
        const result = await connectGoogleAccount();
        if (result) {
          token = result.accessToken;
        } else {
          return alert('Please connect your Google account first');
        }
      } catch (err: any) {
        return alert('Failed to connect Google account: ' + err.message);
      }
    }

    const confirmed = window.confirm(
      'Are you sure you want to prepare submission for this task? This will create a Gmail draft on your behalf.'
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/prepare-submission/${taskId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to prepare submission');
      const data = await res.json();
      
      if (data.error) {
        setSubmissionResult({ title: 'Error', msg: data.error });
        return;
      }
      
      let msg = `Checklist:\n- ${data.checklist.join('\n- ')}\n\n`;
      msg += `A Gmail draft was created with subject: "${data.subject}"\n`;
      const task = tasks.find(t => t.id === taskId);
      if (task?.file_url) {
        msg += `Custom file URL attached: ${task.file_url}\n`;
      } else if (data.driveFile) {
        msg += `Drive file attached: ${data.driveFile.name}\n`;
      }
      msg += `\nReminder: ${data.reminder}`;
      
      setSubmissionResult({ title: 'Submission Package Prepared!', msg });
      
      // Also mark as complete
      if (task) {
        confetti({
          particleCount: 200,
          spread: 120,
          origin: { y: 0.5 },
          colors: ['#B9FF66', '#000000', '#ffffff', '#FF5733']
        });
        
        // Just mark fully complete for demo
        const newTask = { ...task, completion_pct: 100, status: 'on-track' as const, completed_at: new Date().toISOString() };
        setTasks(prev => prev.map(t => t.id === task.id ? newTask : t));
        fetch(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(token && { Authorization: `Bearer ${token}` })
          },
          body: JSON.stringify(newTask)
        });
      }
      
    } catch (e) {
      console.error(e);
      setSubmissionResult({ title: 'Error', msg: 'Failed to prepare submission' });
    }
  };

  const filteredTasks = tasks.filter(t => {
    let matches = true;

    if (selectedDate) {
      if (!t.deadline) matches = false;
      else {
        const taskDate = new Date(t.deadline).toISOString().split('T')[0];
        if (taskDate !== selectedDate) matches = false;
      }
    }

    if (urgencyFilter !== 'all') {
      if (t.status !== urgencyFilter) matches = false;
    }

    if (searchQuery) {
      if (!t.name.toLowerCase().includes(searchQuery.toLowerCase())) matches = false;
    }

    return matches;
  });

  const activeTasks = filteredTasks.filter((t) => t.completion_pct < 100);
  const crisisTasks = filteredTasks.filter((t) => t.status === 'crisis' || t.status === 'at-risk');

  return (
    <div className="min-h-screen bg-white font-sans text-black">
      {/* Header */}
      <header className="bg-white border-b-2 border-black px-6 py-4 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <div className="bg-[#B9FF66] text-black border-2 border-black p-2 rounded-xl">
            <Plane className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">TaskPilot</h1>
        </div>
        <div className="flex items-center gap-4">
          <button 
            onClick={requestNotificationPermission}
            className={`p-2 rounded-full transition-colors hidden sm:block border-2 ${notificationsEnabled ? 'bg-[#B9FF66] text-black border-black' : 'text-gray-500 border-transparent hover:text-black hover:border-black'}`}
            title={notificationsEnabled ? 'Notifications Enabled' : 'Enable Notifications'}
          >
            <Bell className="w-6 h-6" />
          </button>
          <button 
            onClick={() => setShowDailyBrief(true)}
            className="p-2 text-black hover:bg-[#B9FF66] rounded-full transition-colors hidden sm:block border-2 border-transparent hover:border-black"
            title="Daily Brief"
          >
            <BarChart3 className="w-6 h-6" />
          </button>
          
          <button 
            onClick={() => setShowActivityLog(true)}
            className="p-2 text-black hover:bg-[#B9FF66] rounded-full transition-colors hidden sm:block border-2 border-transparent hover:border-black"
            title="Activity Log"
          >
            <Activity className="w-6 h-6" />
          </button>

          <button
            onClick={requestNotificationPermission}
            className={`p-2 rounded-full transition-colors border-2 ${notificationsEnabled ? 'text-black bg-[#B9FF66] border-black' : 'text-gray-500 hover:text-black border-transparent hover:border-black'}`}
            title={notificationsEnabled ? "Notifications enabled" : "Enable notifications"}
          >
            {notificationsEnabled ? <BellRing className="w-6 h-6" /> : <Bell className="w-6 h-6" />}
          </button>

          {needsAuth ? (
            <button 
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="flex items-center gap-2 text-sm font-bold text-black hover:bg-black hover:text-white transition-colors bg-[#B9FF66] border-2 border-black px-6 py-2.5 rounded-[32px] disabled:opacity-50 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-[1px]"
            >
              {isLoggingIn ? 'Signing in...' : 'Sign in'}
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button onClick={() => setShowProfileModal(true)} className="text-sm font-bold border-2 border-black px-4 py-2 rounded-xl hover:bg-[#B9FF66] transition-colors bg-white shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:translate-x-[-1px] hover:translate-y-[-1px]">
                Profile
              </button>
              {user?.photoURL && (
                <img src={user.photoURL} alt="Profile" className="w-10 h-10 rounded-full border-2 border-black" />
              )}
              <span className="text-sm font-bold hidden sm:block">{user?.displayName}</span>
              <button 
                onClick={logout}
                className="p-2 text-black hover:bg-gray-100 rounded-full transition-colors border-2 border-transparent hover:border-black"
                title="Sign out"
              >
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left Column: Input and Today's Tasks */}
        <div className="lg:col-span-8 space-y-8">
          
          {/* Stats Overview */}
          <div className="flex flex-col sm:flex-row gap-4 mb-4">
            {(() => {
              const now = new Date();
              const startOfWeek = new Date(now);
              startOfWeek.setDate(now.getDate() - now.getDay());
              
              const completedThisWeek = tasks.filter(t => {
                if (t.completion_pct >= 100 && t.completed_at) {
                  return new Date(t.completed_at) >= startOfWeek;
                }
                return false;
              }).length;

              const next7Days = new Date(now);
              next7Days.setDate(now.getDate() + 7);

              const dueNext = tasks.filter(t => {
                if (t.completion_pct < 100 && t.deadline) {
                  const d = new Date(t.deadline);
                  return d > now && d <= next7Days;
                }
                return false;
              }).length;

              return (
                <>
                  <div className="flex-1 bg-white border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] p-4 rounded-[20px] flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-gray-500 uppercase tracking-wide">Completed this week</div>
                      <div className="text-3xl font-bold text-black mt-1">{completedThisWeek} task{completedThisWeek === 1 ? '' : 's'}</div>
                    </div>
                    <CheckCircle2 className="w-10 h-10 text-[#B9FF66]" />
                  </div>
                  <div className="flex-1 bg-white border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] p-4 rounded-[20px] flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-gray-500 uppercase tracking-wide">Due next 7 days</div>
                      <div className="text-3xl font-bold text-black mt-1">{dueNext} task{dueNext === 1 ? '' : 's'}</div>
                    </div>
                    <Calendar className="w-10 h-10 text-gray-400" />
                  </div>
                </>
              );
            })()}
          </div>

          {/* Input Area */}
          <section className="bg-[#F3F3F3] rounded-[32px] shadow-[5px_5px_0px_0px_rgba(0,0,0,1)] border-2 border-black p-8">
            <h2 className="text-2xl font-bold mb-6 bg-[#B9FF66] inline-block px-3 py-1 rounded-md border-2 border-black">Add a new task</h2>
            {needsAuth ? (
               <div className="text-center py-6 bg-white rounded-xl border-2 border-black text-black font-medium">
                 Please sign in to add and manage tasks.
               </div>
            ) : (
              <form onSubmit={handleAddTask} className="flex flex-col gap-4">
                <div className="relative">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="e.g. 'Submit ML assignment by Sunday 11 PM'"
                    className="w-full pl-24 pr-40 py-5 bg-white border-2 border-black rounded-[24px] focus:outline-none focus:shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] transition-all text-lg font-medium placeholder:text-gray-400"
                    disabled={isProcessing}
                  />
                  <div className="absolute left-4 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={toggleVoiceInput}
                      className={`p-2 rounded-full transition-colors ${isListening ? 'text-white bg-red-500 animate-pulse border-2 border-black' : 'text-black hover:bg-gray-100'}`}
                      title="Voice input"
                    >
                      <Mic className="w-6 h-6" />
                    </button>
                    <label className="cursor-pointer p-2 rounded-full transition-colors text-black hover:bg-gray-100" title="Upload or take a photo of a reminder">
                      <Camera className="w-6 h-6" />
                      <input 
                        type="file" 
                        accept="image/*" 
                        capture="environment" 
                        className="hidden" 
                        onChange={handleImageUpload}
                        disabled={isProcessing}
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={isProcessing || (!input.trim() && !fileUrl)}
                    className="absolute right-2 top-2 bottom-2 bg-black hover:bg-gray-800 disabled:opacity-50 text-white px-6 rounded-[18px] font-bold transition-colors flex items-center gap-2"
                  >
                    {isProcessing ? (
                      <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                      >
                        <Search className="w-5 h-5" />
                      </motion.div>
                    ) : (
                      <Plus className="w-5 h-5" />
                    )}
                    {isProcessing ? 'Thinking...' : 'Add Task'}
                  </button>
                </div>
                <div className="flex items-center gap-2 px-4 py-2 bg-white rounded-[16px] border-2 border-black">
                  <Paperclip className="w-5 h-5 text-black" />
                  <input 
                    type="url" 
                    value={fileUrl}
                    onChange={(e) => setFileUrl(e.target.value)}
                    placeholder="Optional: Link to file (Drive URL, website, etc.) to submit"
                    className="w-full text-base font-medium bg-transparent outline-none text-black placeholder:text-gray-400"
                  />
                </div>
              </form>
            )}
          </section>

          {/* Active Tasks / Graph */}
          <section>
            {/* Filters Section */}
            <div className="mb-8 flex flex-col md:flex-row gap-4 items-end">
              <div className="flex-1 w-full">
                <label className="block text-sm font-bold mb-2">Search Tasks</label>
                <div className="relative">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                  <input 
                    type="text"
                    placeholder="Search by name..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white border-2 border-black rounded-[20px] px-12 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] focus:outline-none focus:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-medium text-black"
                  />
                </div>
              </div>
              <div className="w-full md:w-48">
                <label className="block text-sm font-bold mb-2">Filter by Urgency</label>
                <select
                  value={urgencyFilter}
                  onChange={(e) => setUrgencyFilter(e.target.value)}
                  className="w-full bg-white border-2 border-black rounded-[20px] px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] focus:outline-none focus:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-bold text-black appearance-none"
                >
                  <option value="all">All Urgencies</option>
                  <option value="crisis">Crisis</option>
                  <option value="at-risk">At Risk</option>
                  <option value="on-track">On Track</option>
                </select>
              </div>
              <div className="w-full md:w-48">
                <label className="block text-sm font-bold mb-2">Select Date</label>
                <input 
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full bg-white border-2 border-black rounded-[20px] px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] focus:outline-none focus:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-bold text-black"
                />
              </div>
              {(selectedDate || urgencyFilter !== 'all' || searchQuery) && (
                <button 
                  onClick={() => { setSelectedDate(''); setUrgencyFilter('all'); setSearchQuery(''); }}
                  className="bg-red-400 text-black border-2 border-black rounded-[20px] px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-bold hover:bg-red-500 whitespace-nowrap"
                >
                  Clear Filters
                </button>
              )}
            </div>

            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-bold bg-[#B9FF66] inline-block px-3 py-1 rounded-md border-2 border-black">
                Active Tasks
              </h2>
              <div className="flex gap-2">
                <button
                  onClick={() => setViewMode('list')}
                  className={`px-4 py-2 font-bold border-2 border-black rounded-[12px] transition-all shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] ${viewMode === 'list' ? 'bg-black text-white' : 'bg-white text-black'}`}
                >
                  List
                </button>
                <button
                  onClick={() => setViewMode('graph')}
                  className={`px-4 py-2 font-bold border-2 border-black rounded-[12px] transition-all shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] ${viewMode === 'graph' ? 'bg-black text-white' : 'bg-white text-black'}`}
                >
                  Graph
                </button>
              </div>
            </div>

            {viewMode === 'graph' ? (
              <DependencyGraph tasks={activeTasks} />
            ) : (
              <div className="space-y-6">
                {activeTasks.length === 0 ? (
                  <div className="text-center py-12 bg-[#F3F3F3] rounded-[32px] border-2 border-black border-dashed text-gray-500 font-medium text-lg">
                    No active tasks. You're all caught up!
                  </div>
                ) : (
                  activeTasks.map((task, index) => (
                  <motion.div
                    initial={{ opacity: 0, y: 20, rotateX: -5, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
                    whileHover={{ scale: 1.01, rotateX: 2, rotateY: 1, z: 20 }}
                    transition={{ type: "spring", stiffness: 400, damping: 25 }}
                    style={{ transformPerspective: 1000 }}
                    key={task.id}
                    className={`rounded-[45px] shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] hover:shadow-[16px_16px_0px_0px_rgba(0,0,0,1)] border-4 border-black p-8 transition-shadow group relative ${index % 2 === 0 ? 'bg-[#F3F3F3]' : 'bg-white'}`}
                  >
                    <button
                      onClick={() => {
                        showToast(`Reminder: ${task.name}`, `Submission Date: ${new Date(task.deadline).toLocaleString()}\nProgress: ${task.completion_pct}%`);
                      }}
                      className="absolute top-6 right-16 p-2 text-black hover:bg-[#B9FF66] border-2 border-transparent hover:border-black rounded-full transition-colors opacity-0 group-hover:opacity-100 bg-white shadow-sm"
                      title="Push Reminder"
                    >
                      <Bell className="w-5 h-5" />
                    </button>
                    <button
                      onClick={() => handleDeleteTask(task.id)}
                      className="absolute top-6 right-6 p-2 text-black hover:bg-black hover:text-white border-2 border-transparent hover:border-black rounded-full transition-colors opacity-0 group-hover:opacity-100 bg-white shadow-sm"
                      title="Delete task"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                    <div className="flex justify-between items-start mb-6 pr-12">
                      <div>
                        <h3 className="text-2xl font-bold text-black bg-white inline-block px-2 rounded-lg border-2 border-black">{task.name}</h3>
                        <div className="flex items-center flex-wrap gap-3 mt-4 text-sm font-bold text-black">
                          <span className="flex items-center gap-1 bg-white px-3 py-1.5 rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                            <Clock className="w-4 h-4" />
                            {new Date(task.deadline).toLocaleString()}
                          </span>
                          <span className={`px-3 py-1.5 rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] uppercase ${
                            task.status === 'crisis' ? 'bg-red-400 text-black' :
                            task.status === 'at-risk' ? 'bg-[#B9FF66] text-black' :
                            'bg-black text-white'
                          }`}>
                            {task.status}
                          </span>
                          {task.file_url && (
                            <a href={task.file_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-black hover:underline bg-[#B9FF66] px-3 py-1.5 rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                              <Paperclip className="w-4 h-4" />
                              Attached File
                            </a>
                          )}
                        </div>
                      </div>
                      
                      <div className="w-20 h-20 shrink-0 ml-4 relative hidden sm:block bg-white rounded-full border-2 border-black p-1 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={[
                                { name: 'Completed', value: task.completion_pct },
                                { name: 'Remaining', value: 100 - task.completion_pct }
                              ]}
                              innerRadius="65%"
                              outerRadius="100%"
                              startAngle={90}
                              endAngle={-270}
                              dataKey="value"
                              stroke="none"
                              animationDuration={500}
                            >
                              <Cell fill={task.status === 'crisis' ? '#f87171' : task.status === 'at-risk' ? '#B9FF66' : '#000000'} />
                              <Cell fill="#e5e5e5" />
                            </Pie>
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex items-center justify-center text-sm font-bold text-black">
                          {task.completion_pct}%
                        </div>
                      </div>
                    </div>
                    
                    <div className="mb-6 flex flex-wrap gap-4">
                      <button 
                        onClick={() => handlePrepareSubmission(task.id)}
                        className="flex-1 sm:w-auto bg-black hover:bg-gray-800 text-white shadow-[4px_4px_0px_0px_rgba(185,255,102,1)] hover:shadow-[2px_2px_0px_0px_rgba(185,255,102,1)] px-6 py-3 rounded-[20px] text-base font-bold transition-all flex items-center justify-center gap-2 active:scale-95 active:translate-y-1"
                      >
                        <Mail className="w-5 h-5" />
                        Prepare Submission
                      </button>
                      <button 
                        onClick={() => handleGetRecommendation(task)}
                        className="flex-1 sm:w-auto bg-white hover:bg-gray-100 text-black border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] px-6 py-3 rounded-[20px] text-base font-bold transition-all flex items-center justify-center gap-2 active:scale-95 active:translate-y-1"
                      >
                        <Sparkles className="w-5 h-5" />
                        How to Solve?
                      </button>
                    </div>

                    <div className="mt-4 sm:hidden">
                      <div className="flex justify-between text-sm text-black mb-2 font-bold">
                        <span>Progress</span>
                        <span>{task.completion_pct}%</span>
                      </div>
                      <div className="w-full bg-white border-2 border-black rounded-full h-4 shadow-inner">
                        <div
                          className={`h-full rounded-full transition-all duration-500 border-r-2 border-black ${task.status === 'crisis' ? 'bg-red-400' : task.status === 'at-risk' ? 'bg-[#B9FF66]' : 'bg-black'}`}
                          style={{ width: `${task.completion_pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-8 space-y-3">
                      <h4 className="text-sm font-bold text-black uppercase tracking-wider mb-4 bg-white inline-block px-2 border-2 border-black rounded-md shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">Subtasks</h4>
                      {task.subtasks.map((st) => (
                        <div key={st.id} className={`flex items-center gap-4 p-4 border-2 border-black hover:shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] rounded-[20px] transition-all group ${st.completed ? 'bg-gray-200' : 'bg-white'}`}>
                          <button onClick={() => handleToggleSubtask(task.id, st.id)} className={`transition-colors flex-shrink-0 ${st.completed ? 'text-black' : 'text-gray-300 hover:text-black'}`}>
                            <CheckCircle2 className="w-7 h-7" />
                          </button>
                          <span onClick={() => handleToggleSubtask(task.id, st.id)} className={`text-base font-bold flex-1 transition-all cursor-pointer ${st.completed ? 'text-gray-500 line-through' : 'text-black'}`}>{st.name}</span>
                          <span className="text-sm font-bold text-black bg-[#B9FF66] px-3 py-1 rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">{st.estimated_mins}m</span>
                          {!st.completed && (
                            <button
                              onClick={() => setFocusSubtask({ taskId: task.id, subtaskId: st.id })}
                              className="opacity-0 group-hover:opacity-100 transition-opacity p-2 text-white bg-black hover:bg-gray-800 rounded-xl ml-2 shadow-[2px_2px_0px_0px_rgba(185,255,102,1)]"
                              title="Enter Focus Mode"
                            >
                              <Sparkles className="w-5 h-5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </motion.div>
                ))
              )}
            </div>
            )}
          </section>

        </div>

        {/* Right Column: Alerts & AI Tools */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#B9FF66] rounded-[45px] border-2 border-black p-8 sticky top-24 shadow-[5px_5px_0px_0px_rgba(0,0,0,1)]">
            <div className="flex flex-col gap-6 mb-8">
              <h2 className="text-black font-bold text-2xl flex items-center gap-3 bg-white inline-flex w-fit px-4 py-2 rounded-xl border-2 border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]">
                <Sparkles className="w-6 h-6" />
                AI Tools
              </h2>

              <button 
                onClick={handleScanWorkspace}
                disabled={isProcessing}
                className="bg-white hover:bg-gray-100 text-black border-2 border-black font-bold py-3 px-4 rounded-[20px] shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:translate-y-1"
              >
                <Calendar className="w-5 h-5" />
                Scan Calendar & Gmail
              </button>

              <button 
                onClick={handleFailureForecast}
                disabled={isProcessing}
                className="bg-white hover:bg-gray-100 text-black border-2 border-black font-bold py-3 px-4 rounded-[20px] shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:translate-y-1"
              >
                <Activity className="w-5 h-5" />
                Forecast Failures
              </button>
              
              <div className="flex items-center justify-between bg-white border-2 border-black rounded-[20px] p-4 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] mt-4">
                <div className="font-bold text-black flex items-center gap-2">
                  <Sparkles className="w-5 h-5" />
                  Global Automation
                </div>
                <button
                  onClick={() => setGlobalAutomationEnabled(!globalAutomationEnabled)}
                  className={`w-14 h-8 flex items-center rounded-full p-1 border-2 border-black transition-colors ${globalAutomationEnabled ? 'bg-[#B9FF66]' : 'bg-gray-300'}`}
                >
                  <div className={`bg-black w-5 h-5 rounded-full shadow-md transform transition-transform ${globalAutomationEnabled ? 'translate-x-6' : ''}`} />
                </button>
              </div>

              <div className="flex flex-col gap-3 bg-white border-2 border-black rounded-[20px] p-4 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-black flex items-center gap-2">
                    <Mail className="w-5 h-5" />
                    Hourly Email Reminders
                  </div>
                  <button
                    onClick={() => {
                      const willEnable = !emailRemindersEnabled;
                      setEmailRemindersEnabled(willEnable);
                      addLog('info', `Hourly email reminders ${willEnable ? 'enabled' : 'disabled'}`);
                      if (willEnable && 'Notification' in window && Notification.permission !== 'granted' && Notification.permission !== 'denied') {
                        Notification.requestPermission();
                      }
                    }}
                    className={`w-14 h-8 flex items-center rounded-full p-1 border-2 border-black transition-colors ${emailRemindersEnabled ? 'bg-[#B9FF66]' : 'bg-gray-300'}`}
                  >
                    <div className={`bg-black w-5 h-5 rounded-full shadow-md transform transition-transform ${emailRemindersEnabled ? 'translate-x-6' : ''}`} />
                  </button>
                </div>
                {emailRemindersEnabled && (
                  <button
                    onClick={sendHourlyReminder}
                    disabled={isSendingReminder}
                    className="mt-2 bg-[#F3F3F3] hover:bg-[#E5E5E5] text-black text-sm font-bold py-2 px-4 rounded-xl border-2 border-black transition-colors disabled:opacity-50"
                  >
                    {isSendingReminder ? 'Sending...' : 'Test Send Now'}
                  </button>
                )}
              </div>

              <button 
                onClick={runCrisisAgent}
                disabled={isAgentRunning || globalAutomationEnabled}
                className="bg-black hover:bg-gray-800 text-white font-bold py-4 px-6 rounded-[20px] shadow-[4px_4px_0px_0px_rgba(255,255,255,1)] hover:shadow-[2px_2px_0px_0px_rgba(255,255,255,1)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:translate-y-1 mt-4"
              >
                {isAgentRunning ? 'Analyzing...' : (globalAutomationEnabled ? 'Auto-Running...' : 'Run Gemini Analysis')}
              </button>
            </div>
            
            {/* AAA Help Section */}
            <div className="mt-8 bg-white border-2 border-black rounded-[24px] p-5 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
              <h3 className="font-bold text-black text-lg mb-3">AAA Help</h3>
              <p className="text-sm font-medium text-gray-600 mb-4">Request a draft message (e.g. "ask for 5 days leave") and auto-generate an email.</p>
              <form onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                handleAAAHelp(fd.get('aaa_prompt') as string);
                e.currentTarget.reset();
              }}>
                <input 
                  type="text" 
                  name="aaa_prompt" 
                  placeholder="What do you need?" 
                  className="w-full border-2 border-black rounded-xl px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#B9FF66] mb-3"
                  required
                />
                <button type="submit" disabled={isProcessing} className="w-full bg-black text-white font-bold py-2 rounded-xl disabled:opacity-50">Generate & Send</button>
              </form>
            </div>

            {recoveryPlan && (
              <div className="mt-6 bg-white rounded-3xl p-6 shadow-[5px_5px_0px_0px_rgba(0,0,0,1)] border-2 border-black text-sm text-black">
                 <h4 className="font-bold text-black mb-3 flex items-center gap-2 text-lg">
                    <Sparkles className="w-5 h-5 text-[#B9FF66] fill-[#B9FF66] stroke-black" />
                    Gemini Recovery Plan
                 </h4>
                 <p className="whitespace-pre-wrap leading-relaxed font-medium">{recoveryPlan}</p>
              </div>
            )}

            {crisisTasks.length > 0 && (
              <div className="mt-6 space-y-4">
                <h3 className="font-bold text-xl text-black">Crisis Alerts</h3>
                {crisisTasks.map(task => {
                  const hoursLeft = Math.max(0, Math.round((new Date(task.deadline).getTime() - new Date().getTime()) / 3600000));
                  return (
                    <div key={task.id} className="bg-white rounded-[24px] p-5 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] border-2 border-black transition-all hover:-translate-y-1 hover:shadow-[5px_5px_0px_0px_rgba(0,0,0,1)]">
                      <h3 className="font-bold text-black text-lg">{task.name}</h3>
                      <p className={`text-sm mt-3 font-bold inline-block px-3 py-1.5 rounded-full border-2 border-black bg-red-400 text-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]`}>
                        CRISIS: Due in {hoursLeft} hours
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      </main>

      {/* Toasts Container */}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 pointer-events-none">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div 
              key={toast.id}
              initial={{ opacity: 0, y: 50, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="bg-white rounded-xl shadow-lg border border-slate-200 p-4 max-w-sm w-full pointer-events-auto"
            >
              <div className="flex items-start gap-3">
                <div className="bg-blue-100 text-blue-600 p-2 rounded-lg shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900">{toast.title}</h4>
                  <p className="text-xs text-slate-600 mt-1 whitespace-pre-wrap leading-relaxed">{toast.body}</p>
                </div>
                <button 
                  onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
                  className="text-slate-400 hover:text-slate-600 p-1 -mt-1 shrink-0"
                >
                  <Plus className="w-4 h-4 rotate-45" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Daily Briefing Overlay */}
      {showDailyBrief && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white rounded-[32px] border-4 border-black shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] p-8 max-w-2xl w-full"
          >
            {(() => {
              const now = new Date();
              const startOfWeek = new Date(now);
              startOfWeek.setDate(now.getDate() - now.getDay());
              
              const completedThisWeek = tasks.filter(t => {
                if (t.completion_pct >= 100 && t.completed_at) {
                  return new Date(t.completed_at) >= startOfWeek;
                }
                return false;
              }).length;

              const next7Days = new Date(now);
              next7Days.setDate(now.getDate() + 7);

              const dueNext = tasks.filter(t => {
                if (t.completion_pct < 100 && t.deadline) {
                  const d = new Date(t.deadline);
                  return d > now && d <= next7Days;
                }
                return false;
              }).length;

              return (
                <>
                  <div className="flex justify-between items-start mb-6 pr-4">
                    <div>
                      <h2 className="text-3xl font-bold text-black inline-block bg-[#B9FF66] px-4 py-2 border-2 border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] rounded-xl">Daily Briefing</h2>
                      <p className="text-gray-600 mt-4 font-bold text-lg">Your task analysis for today.</p>
                    </div>
                    <button 
                      onClick={() => setShowDailyBrief(false)}
                      className="text-black hover:bg-[#B9FF66] border-2 border-black bg-white shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 p-3 rounded-full transition-all"
                    >
                      <Plus className="w-6 h-6 rotate-45" />
                    </button>
                  </div>

                  <div className="flex gap-4 mb-6">
                    <div className="flex-1 bg-white border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] p-4 rounded-[20px] text-center">
                      <div className="text-4xl font-bold text-black">{completedThisWeek}</div>
                      <div className="text-sm font-bold text-gray-500 uppercase tracking-wide mt-1">Completed This Week</div>
                    </div>
                    <div className="flex-1 bg-[#B9FF66] border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] p-4 rounded-[20px] text-center">
                      <div className="text-4xl font-bold text-black">{dueNext}</div>
                      <div className="text-sm font-bold text-gray-500 uppercase tracking-wide mt-1">Due Next 7 Days</div>
                    </div>
                    <div className="flex-1 bg-[#f87171] border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] p-4 rounded-[20px] text-center text-white">
                      <div className="text-4xl font-bold">{crisisTasks.length}</div>
                      <div className="text-sm font-bold uppercase tracking-wide mt-1 text-white/90">In Crisis</div>
                    </div>
                  </div>

                  <div className="h-48 mb-8 bg-[#F3F3F3] p-4 rounded-[20px] border-2 border-black shadow-[inset_2px_2px_0px_0px_rgba(0,0,0,0.1)]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={[
                        { name: 'Completed', value: tasks.filter(t => t.completion_pct >= 100).length, fill: '#000000' },
                        { name: 'On Track', value: tasks.filter(t => t.status === 'on-track' && t.completion_pct < 100).length, fill: '#000000' },
                        { name: 'At Risk', value: tasks.filter(t => t.status === 'at-risk').length, fill: '#B9FF66' },
                        { name: 'Crisis', value: tasks.filter(t => t.status === 'crisis').length, fill: '#f87171' },
                      ]}>
                        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fill: '#000', fontWeight: 'bold'}} />
                        <YAxis axisLine={false} tickLine={false} tick={{fill: '#000', fontWeight: 'bold'}} />
                        <RechartsTooltip cursor={{fill: 'rgba(0,0,0,0.05)'}} contentStyle={{ borderRadius: '16px', border: '2px solid #000', boxShadow: '4px 4px 0px 0px rgba(0,0,0,1)', backgroundColor: '#fff', fontWeight: 'bold' }} />
                        <Bar dataKey="value" radius={[4, 4, 0, 0]} stroke="#000" strokeWidth={2} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="flex gap-4">
                    <button 
                      onClick={() => {
                        showToast('TaskPilot Daily Briefing', `You have ${activeTasks.length} active tasks, ${dueNext} due next 7 days, and ${completedThisWeek} completed this week.`);
                      }}
                      className="flex-1 bg-black hover:bg-gray-800 text-white font-bold py-4 rounded-[20px] border-4 border-transparent hover:border-[#B9FF66] transition-all shadow-[4px_4px_0px_0px_rgba(185,255,102,1)] hover:shadow-[2px_2px_0px_0px_rgba(185,255,102,1)] hover:-translate-y-1 active:translate-y-1 flex items-center justify-center gap-3 text-lg"
                    >
                      <BellRing className="w-6 h-6 text-[#B9FF66]" />
                      Push Summary to Device
                    </button>
                  </div>
                </>
              );
            })()}
          </motion.div>
        </div>
      )}

      <AnimatePresence>
        {focusSubtask && (() => {
          const task = tasks.find(t => t.id === focusSubtask.taskId);
          const subtask = task?.subtasks.find(st => st.id === focusSubtask.subtaskId);
          if (!task || !subtask) return null;
          return (
            <FocusMode 
              key="focus-mode"
              task={task} 
              subtask={subtask} 
              onClose={() => setFocusSubtask(null)} 
              onComplete={() => {
                if (!subtask.completed) {
                  handleToggleSubtask(task.id, subtask.id);
                }
              }} 
            />
          );
        })()}
      </AnimatePresence>

      <AnimatePresence>
        {submissionResult && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-[32px] p-8 max-w-3xl w-full shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-4 border-black relative max-h-[90vh] overflow-y-auto flex flex-col"
            >
              <button 
                onClick={() => setSubmissionResult(null)}
                className="absolute top-6 right-6 p-2 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 z-10"
              >
                <X className="w-6 h-6" />
              </button>
              
              <h2 className="text-3xl font-bold text-black mb-6 pr-12 shrink-0">{submissionResult.title}</h2>
              <div className="bg-[#F3F3F3] border-2 border-black rounded-[20px] p-6 shadow-[inset_2px_2px_0px_0px_rgba(0,0,0,0.1)] markdown-body text-black prose max-w-none overflow-y-auto min-h-0">
                <Markdown>{submissionResult.msg}</Markdown>
              </div>
              
              <button 
                onClick={() => setSubmissionResult(null)}
                className="w-full mt-8 bg-[#B9FF66] text-black font-bold py-4 rounded-[20px] border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 transition-all active:translate-y-1 text-lg shrink-0"
              >
                Awesome!
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {emailDraft && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-[32px] p-8 max-w-2xl w-full shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-4 border-black relative max-h-[90vh] overflow-y-auto"
            >
              <button 
                onClick={() => setEmailDraft(null)}
                className="absolute top-6 right-6 p-2 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1"
              >
                <X className="w-6 h-6" />
              </button>
              
              <h2 className="text-3xl font-bold text-black mb-6 pr-12 flex items-center gap-2"><Mail className="w-8 h-8"/> Review Email</h2>
              <div className="space-y-4">
                <div>
                  <label className="block font-bold mb-1">To:</label>
                  <input type="email" value={emailDraft.recipient} onChange={e => setEmailDraft({...emailDraft, recipient: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" placeholder="recipient@example.com" />
                </div>
                <div>
                  <label className="block font-bold mb-1">Subject:</label>
                  <input type="text" value={emailDraft.subject} onChange={e => setEmailDraft({...emailDraft, subject: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" />
                </div>
                <div>
                  <label className="block font-bold mb-1">Message:</label>
                  <textarea value={emailDraft.body} onChange={e => setEmailDraft({...emailDraft, body: e.target.value})} className="w-full h-48 border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] font-medium leading-relaxed"></textarea>
                </div>
              </div>
              
              <button 
                onClick={handleSendEmail}
                disabled={isProcessing}
                className="w-full mt-6 bg-[#B9FF66] text-black font-bold py-4 rounded-[20px] border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 transition-all active:translate-y-1 text-lg flex justify-center items-center gap-2 disabled:opacity-50"
              >
                <Plane className="w-6 h-6" />
                Send via Gmail
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showActivityLog && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-[32px] p-8 max-w-2xl w-full shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-4 border-black relative flex flex-col max-h-[80vh]"
            >
              <button 
                onClick={() => setShowActivityLog(false)}
                className="absolute top-6 right-6 p-2 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 z-10"
              >
                <X className="w-6 h-6" />
              </button>
              
              <div className="flex items-center gap-3 mb-6 pr-12">
                <div className="bg-[#B9FF66] text-black border-2 border-black p-2 rounded-xl">
                  <Activity className="w-6 h-6" />
                </div>
                <h2 className="text-3xl font-bold text-black tracking-tight">Activity Log</h2>
              </div>

              <div className="flex-1 overflow-y-auto pr-4 space-y-4 font-mono text-sm">
                {activityLogs.length === 0 ? (
                  <div className="text-center py-12 text-gray-500 italic">
                    No activity recorded yet.
                  </div>
                ) : (
                  activityLogs.map(log => (
                    <div key={log.id} className="bg-[#F3F3F3] border-2 border-black rounded-[16px] p-4 flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold flex items-center gap-2">
                          {log.type === 'success' && <div className="w-3 h-3 rounded-full bg-[#B9FF66] border border-black" />}
                          {log.type === 'error' && <div className="w-3 h-3 rounded-full bg-red-500 border border-black" />}
                          {log.type === 'info' && <div className="w-3 h-3 rounded-full bg-blue-400 border border-black" />}
                          {log.type.toUpperCase()}
                        </span>
                        <span className="text-gray-500">{log.timestamp}</span>
                      </div>
                      <p className="font-bold text-base">{log.message}</p>
                      {log.details && (
                        <p className="text-gray-600 bg-white border border-gray-300 p-2 rounded-lg mt-1 break-words whitespace-pre-wrap">
                          {log.details}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <Chatbot tasks={tasks} />
      <AnimatePresence>
        {showPhoneLogin && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#F3F3F3] rounded-[32px] p-8 max-w-md w-full shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-4 border-black relative"
            >
              <button 
                onClick={() => {
                  setShowPhoneLogin(false);
                  setVerificationSent(false);
                }}
                className="absolute top-6 right-6 p-2 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 z-10"
              >
                <X className="w-6 h-6" />
              </button>
              
              <h2 className="text-3xl font-bold text-black mb-6 pr-12">Sign In</h2>
              <div id="recaptcha-container" className="mb-4"></div>
              
              {!verificationSent ? (
                <form onSubmit={handleSendCode} className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold mb-2 text-black">Phone Number</label>
                    <input 
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+1234567890"
                      className="w-full bg-white border-2 border-black rounded-[20px] px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] focus:outline-none focus:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-medium text-black"
                      required
                    />
                  </div>
                  <button 
                    type="submit"
                    disabled={isLoggingIn}
                    className="w-full bg-[#B9FF66] text-black font-bold py-4 rounded-[20px] border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 transition-all active:translate-y-1 text-lg disabled:opacity-50"
                  >
                    {isLoggingIn ? 'Sending...' : 'Send Verification Code'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyCode} className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold mb-2 text-black">Verification Code</label>
                    <input 
                      type="text"
                      value={verificationCode}
                      onChange={(e) => setVerificationCode(e.target.value)}
                      placeholder="123456"
                      className="w-full bg-white border-2 border-black rounded-[20px] px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] focus:outline-none focus:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition-all font-medium text-black"
                      required
                    />
                  </div>
                  <button 
                    type="submit"
                    disabled={isLoggingIn}
                    className="w-full bg-[#B9FF66] text-black font-bold py-4 rounded-[20px] border-4 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 transition-all active:translate-y-1 text-lg disabled:opacity-50"
                  >
                    {isLoggingIn ? 'Verifying...' : 'Verify Code'}
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showProfileModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-[32px] p-8 max-w-2xl w-full shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] border-4 border-black relative max-h-[90vh] overflow-y-auto"
            >
              <button 
                onClick={() => setShowProfileModal(false)}
                className="absolute top-6 right-6 p-2 text-black hover:bg-[#B9FF66] transition-colors bg-white rounded-full border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:-translate-y-1 z-10"
              >
                <X className="w-6 h-6" />
              </button>
              <h2 className="text-3xl font-bold text-black mb-6">About Me / Profile</h2>
              <div className="space-y-4">
                <div>
                  <label className="block font-bold mb-1">Mobile Number</label>
                  <input type="text" value={userProfile.phone || ''} onChange={e => setUserProfile({...userProfile, phone: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" placeholder="e.g. +1 234 567 890" />
                </div>
                <div>
                  <label className="block font-bold mb-1">Primary Gmail</label>
                  <input type="email" value={userProfile.email || ''} onChange={e => setUserProfile({...userProfile, email: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" placeholder="your@gmail.com" />
                </div>
                <div>
                  <label className="block font-bold mb-1">I am a...</label>
                  <select value={userProfile.status || ''} onChange={e => setUserProfile({...userProfile, status: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                    <option value="">Select...</option>
                    <option value="student">Student</option>
                    <option value="company">Company Professional</option>
                  </select>
                </div>
                {userProfile.status === 'company' && (
                  <>
                    <div>
                      <label className="block font-bold mb-1">Company Name</label>
                      <input type="text" value={userProfile.companyName || ''} onChange={e => setUserProfile({...userProfile, companyName: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">Role/Title</label>
                      <input type="text" value={userProfile.companyRole || ''} onChange={e => setUserProfile({...userProfile, companyRole: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" />
                    </div>
                  </>
                )}
                {userProfile.status === 'student' && (
                  <>
                    <div>
                      <label className="block font-bold mb-1">College Name</label>
                      <input type="text" value={userProfile.collegeName || ''} onChange={e => setUserProfile({...userProfile, collegeName: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">Student Roll No.</label>
                      <input type="text" value={userProfile.rollNo || ''} onChange={e => setUserProfile({...userProfile, rollNo: e.target.value})} className="w-full border-2 border-black rounded-xl p-3 focus:ring-[#B9FF66] focus:border-[#B9FF66] shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" />
                    </div>
                  </>
                )}
                
                <div className="pt-4 border-t-2 border-black mt-4">
                  <h3 className="font-bold text-lg mb-2 text-black">Integrations</h3>
                  <button 
                    onClick={handleConnectGoogle}
                    className="w-full flex justify-center items-center gap-2 bg-white text-black font-bold py-3 rounded-xl hover:bg-gray-100 border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] transition-all active:translate-y-1 mb-4"
                  >
                    <img src="https://www.gstatic.com/images/branding/product/1x/gsa_512dp.png" alt="Google" className="w-5 h-5 bg-white rounded-full" />
                    Connect Google (Calendar, Tasks, Gmail)
                  </button>
                </div>

                <button onClick={() => setShowProfileModal(false)} className="w-full mt-2 bg-black text-white font-bold py-3 rounded-xl hover:bg-gray-800 border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] transition-all active:translate-y-1">
                  Save Profile
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
