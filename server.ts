import 'dotenv/config';
import express from 'express';
import path from 'path';
import http from 'http';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, ThinkingLevel, Modality, LiveServerMessage } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Simple in-memory storage for Step 1
const tasks: any[] = [];
let nextId = 1;

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));

  // POST /api/task-recommendation
  app.post('/api/task-recommendation', async (req, res) => {
    try {
      const { task } = req.body;
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Provide a step-by-step recommendation on how to solve this task: "${task.name}". 
If applicable, include direct URLs/links to tools, websites, or resources that would help.
Current task context: ${JSON.stringify(task)}`,
        config: {
          systemInstruction: 'You are a helpful productivity assistant. Provide clear, actionable steps to solve the given task, including relevant web links if useful.',
        }
      });
      res.json({ recommendation: response.text });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: 'Failed to generate recommendation' });
    }
  });

  // GET /api/tasks — return all tasks with current status
  app.get('/api/tasks', (req, res) => {
    res.json(tasks);
  });

  // PATCH /api/tasks/:id
  app.patch('/api/tasks/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const index = tasks.findIndex(t => t.id === id);
    if (index !== -1) {
      tasks[index] = { ...tasks[index], ...req.body };
      res.json(tasks[index]);
    } else {
      res.status(404).json({ error: 'Task not found' });
    }
  });

  // DELETE /api/tasks/:id
  app.delete('/api/tasks/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const index = tasks.findIndex(t => t.id === id);
    if (index !== -1) {
      tasks.splice(index, 1);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Task not found' });
    }
  });

  // POST /api/tasks/sync
  app.post('/api/tasks/sync', (req, res) => {
    const task = req.body;
    const existing = tasks.find(t => t.id === task.id);
    if (!existing) {
      tasks.push(task);
    } else {
      Object.assign(existing, task);
    }
    res.json({ success: true });
  });

  // POST /api/extract-tasks-from-image — parse image using Gemini and return an array of tasks
  app.post('/api/extract-tasks-from-image', async (req, res) => {
    try {
      const { imageBase64, localTime, timezone } = req.body;
      if (!imageBase64) return res.status(400).json({ error: 'Image is required' });

      const currentTime = localTime || new Date().toString();
      const tzInfo = timezone ? ` in timezone ${timezone}` : '';

      const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: [
          `The user's current date and time is ${currentTime}${tzInfo}. Extract all tasks or reminders visible in this image. Convert them into actionable tasks with deadlines if possible.`,
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: base64Data
            }
          }
        ],
        config: {
          systemInstruction: 'You are a task extraction assistant. Identify tasks from the provided image and return them as a JSON array of task objects.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: 'Short task title' },
                deadline: { type: Type.STRING, description: 'Deadline in YYYY-MM-DD HH:mm:ss format, empty if none' },
                completion_pct: { type: Type.INTEGER, description: 'Estimated progress, 0 by default' },
                assignee: { type: Type.STRING, description: 'Assignee name, User by default' }
              },
              required: ['name', 'deadline', 'completion_pct', 'assignee']
            }
          }
        }
      });
      
      const parsedTasks = JSON.parse(response.text || '[]');
      res.json({ tasks: parsedTasks });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: e.message || 'Failed to extract tasks' });
    }
  });

  // POST /api/tasks — accept natural language task input, send to Gemini
  app.post('/api/tasks', async (req, res) => {
    const { input, file_url, localTime, timezone } = req.body;
    if (!input) {
      return res.status(400).json({ error: 'Input is required' });
    }

    try {
      const currentTime = localTime || new Date().toString();
      const tzInfo = timezone ? ` in timezone ${timezone}` : '';
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `You are a productivity planner. The user's current date and time is ${currentTime}${tzInfo}. Given this task description, extract the details: "${input}"`,
        config: {
          systemInstruction: 'You are a productivity planner. Extract the task details into JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Task name' },
              deadline: { type: Type.STRING, description: 'Final deadline (ISO date string)' },
              subtasks: {
                type: Type.ARRAY,
                description: 'List of subtasks needed to complete it (max 5)',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    estimated_mins: { type: Type.NUMBER, description: 'Estimated time in minutes' },
                  },
                  required: ['name', 'estimated_mins']
                }
              }
            },
            required: ['name', 'deadline', 'subtasks']
          }
        }
      });

      const parsed = JSON.parse(response.text || '{}');
      
      const newTask = {
        id: nextId++,
        name: parsed.name || 'Untitled Task',
        deadline: parsed.deadline || new Date().toISOString(),
        status: 'on-track', // default
        completion_pct: 0,
        raw_input: input,
        file_url: file_url || '',
        subtasks: (parsed.subtasks || []).map((st: any, idx: number) => ({
          id: idx + 1,
          name: st.name,
          estimated_mins: st.estimated_mins,
          completed: false,
          order: idx
        }))
      };

      tasks.push(newTask);
      res.json(newTask);
    } catch (error: any) {
      console.error('Error generating tasks:', error);
      res.status(500).json({ error: 'Failed to process task' });
    }
  });

  // POST /api/scan-workspace — scan Calendar and Gmail for events/emails and create tasks
  app.post('/api/scan-workspace', async (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const { localTime, timezone } = req.body;
      const currentTime = localTime || new Date().toString();
      const tzInfo = timezone ? ` in timezone ${timezone}` : '';

      // Fetch Calendar Events
      let calendarData = '';
      try {
        const timeMin = new Date().toISOString();
        const calRes = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${timeMin}&maxResults=10&singleEvents=true&orderBy=startTime`, {
          headers: { Authorization: token }
        });
        if (calRes.ok) {
          const events = await calRes.json();
          calendarData = JSON.stringify((events.items || []).map((e: any) => ({
            summary: e.summary,
            start: e.start?.dateTime || e.start?.date,
            end: e.end?.dateTime || e.end?.date
          })));
        }
      } catch(e) {
        console.error('Calendar fetch error', e);
      }

      // Fetch Gmail (unread recent messages)
      let gmailData = '';
      try {
        const gmailListRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread&maxResults=5`, {
          headers: { Authorization: token }
        });
        if (gmailListRes.ok) {
          const messageList = await gmailListRes.json();
          const messages = [];
          for (const msg of (messageList.messages || [])) {
            const msgRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`, {
              headers: { Authorization: token }
            });
            if (msgRes.ok) {
              const msgData = await msgRes.json();
              const subject = msgData.payload.headers.find((h: any) => h.name === 'Subject')?.value;
              const from = msgData.payload.headers.find((h: any) => h.name === 'From')?.value;
              messages.push({ subject, from, snippet: msgData.snippet });
            }
          }
          gmailData = JSON.stringify(messages);
        }
      } catch(e) {
        console.error('Gmail fetch error', e);
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `The current time is ${currentTime}${tzInfo}.
Calendar Events:
${calendarData}

Unread Emails:
${gmailData}

Analyze these calendar events and emails. If any represent actionable tasks or upcoming meetings that require preparation, extract them into tasks. Try to map them as blocking or dependent if they are related to existing tasks (we don't have existing tasks context here, so just extract new tasks).`,
        config: {
          systemInstruction: 'You are an assistant that creates tasks from emails and calendar events. Return a JSON array of task objects.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                deadline: { type: Type.STRING },
                completion_pct: { type: Type.INTEGER },
                assignee: { type: Type.STRING },
                dependencies: { type: Type.ARRAY, items: { type: Type.INTEGER }, description: 'Array of task IDs this task depends on. Leave empty if none.' }
              },
              required: ['name', 'deadline']
            }
          }
        }
      });

      const newTasksRaw = JSON.parse(response.text || '[]');
      const createdTasks = [];
      for (const t of newTasksRaw) {
        const newTask = {
          id: Date.now() + Math.random(),
          name: t.name,
          deadline: t.deadline || '',
          status: 'on-track',
          completion_pct: t.completion_pct || 0,
          assignee: t.assignee || 'User',
          subtasks: [],
          dependencies: t.dependencies || []
        };
        tasks.push(newTask);
        createdTasks.push(newTask);
      }

      res.json({ tasks: createdTasks });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: 'Failed to scan workspace' });
    }
  });

  // POST /api/failure-forecast — forecast failures based on tasks
  app.post('/api/failure-forecast', async (req, res) => {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Analyze these tasks and forecast potential failures or bottlenecks. Tasks: ${JSON.stringify(tasks)}`,
        config: {
          systemInstruction: 'You are a failure forecaster. Analyze tasks and provide a short paragraph warning the user about potential pileups, missed deadlines, or blocking dependency issues.',
        }
      });
      res.json({ forecast: response.text });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: 'Failed to forecast' });
    }
  });

  // POST /api/aaa-help — generate and return message
  app.post('/api/aaa-help', async (req, res) => {
    try {
      const { prompt, userProfile } = req.body;
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Generate a draft email/message for the following request: ${prompt}\n\nHere is the user profile to use for signatures/context if needed: ${JSON.stringify(userProfile)}`,
        config: {
          systemInstruction: 'You are an assistant. Generate a professional and concise email/message body directly based on the request. Also extract the subject and recipient email if mentioned. Return a JSON object.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              draft: { type: Type.STRING },
              subject: { type: Type.STRING },
              recipient: { type: Type.STRING, description: 'The recipient email address if mentioned in the prompt, otherwise empty string' }
            },
            required: ['draft', 'subject', 'recipient']
          }
        }
      });
      const parsed = JSON.parse(response.text || '{}');
      res.json(parsed);
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: 'Failed to generate message' });
    }
  });

  // POST /api/send-email — send email via Gmail API
  app.post('/api/send-email', async (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const { to, subject, body } = req.body;
      const rawMessage = [
        'To: ' + to,
        'Subject: ' + subject,
        '',
        body
      ].join('\n');
      const encodedMessage = Buffer.from(rawMessage).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      
      const gmailRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          'Authorization': token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ raw: encodedMessage })
      });
      
      if (!gmailRes.ok) {
        const errData = await gmailRes.json();
        console.error('Gmail send error', errData);
        throw new Error('Failed to send email via Gmail');
      }
      
      res.json({ success: true });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: 'Failed to send email' });
    }
  });

  // POST /api/agent/run — trigger the crisis detection agent
  app.post('/api/agent/run', async (req, res) => {
    try {
      const { localTime, timezone } = req.body;
      const token = req.headers.authorization;
      const currentTime = localTime || new Date().toString();
      const tzInfo = timezone ? ` in timezone ${timezone}` : '';
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Analyze these tasks and detect crises. The user's current date and time is ${currentTime}${tzInfo}. Look for tasks that indicate an action you should perform automatically (e.g., "send an email regarding..."). ONLY send emails for tasks where completion_pct is less than 100. Tasks: ${JSON.stringify(tasks)}`,
        config: {
          systemInstruction: 'You are an advanced AI assistant. Analyze tasks to identify at-risk tasks (< 50% done, < 24h left) and crisis tasks (< 20% done, < 6h left). Also identify if any tasks require you to send an email automatically (like sending an email about joining a company, or notifying someone). Output a recovery plan, status arrays, and an array of emails to send.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              at_risk: { type: Type.ARRAY, items: { type: Type.NUMBER }, description: 'Array of task IDs at risk' },
              crisis: { type: Type.ARRAY, items: { type: Type.NUMBER }, description: 'Array of task IDs in crisis' },
              conflicts: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Descriptions of conflicts' },
              recovery_plan: { type: Type.STRING, description: 'General recovery plan message to return to the user' },
              emails_to_send: { 
                type: Type.ARRAY, 
                items: { 
                  type: Type.OBJECT,
                  properties: {
                    to: { type: Type.STRING, description: 'Email address (or name if address unknown) to send to' },
                    subject: { type: Type.STRING, description: 'Email subject' },
                    body: { type: Type.STRING, description: 'Email body content' },
                    related_task_id: { type: Type.NUMBER, description: 'ID of the task this resolves' }
                  }
                },
                description: 'Emails that should be automatically sent'
              }
            }
          }
        }
      });
      
      const parsed = JSON.parse(response.text || '{}');
      
      // Update task statuses based on agent response
      tasks.forEach(t => {
        if (parsed.crisis?.includes(t.id)) t.status = 'crisis';
        else if (parsed.at_risk?.includes(t.id)) t.status = 'at-risk';
        else t.status = 'on-track';
      });

      let emailsSent = 0;
      if (parsed.emails_to_send && parsed.emails_to_send.length > 0 && token) {
        for (const email of parsed.emails_to_send) {
          try {
            // Ensure email address format, fallback if name provided instead
            const recipient = email.to.includes('@') ? email.to : `${email.to.replace(/\s+/g, '').toLowerCase()}@example.com`;
            const emailText = `To: ${recipient}\nSubject: ${email.subject}\nContent-Type: text/plain; charset="UTF-8"\n\n${email.body}`;
            const raw = Buffer.from(emailText).toString('base64url');
            
            await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
              method: 'POST',
              headers: {
                Authorization: token,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ raw })
            });
            emailsSent++;

            // Optionally mark subtasks completed
            if (email.related_task_id) {
              const t = tasks.find(x => x.id === email.related_task_id);
              if (t) {
                t.subtasks.forEach(st => st.completed = true);
                t.completion_pct = 100;
                t.status = 'on-track';
              }
            }
          } catch (e) {
            console.error('Failed to send email:', e);
          }
        }
      }

      if (emailsSent > 0) {
        parsed.recovery_plan += `\n\n(Automatically sent ${emailsSent} email(s) via Gmail based on your tasks!)`;
      }
      
      res.json({ result: parsed, tasks });
    } catch (error: any) {
      console.error('Agent run error:', error);
      res.status(500).json({ error: 'Failed to run agent' });
    }
  });

  // POST /api/calendar/block — create Google Calendar time blocks
  app.post('/api/calendar/block', async (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const { subtask } = req.body;
    if (!subtask) return res.status(400).json({ error: 'Subtask is required' });
    
    try {
      const start = new Date();
      start.setHours(start.getHours() + 1); // Start in 1 hour
      const end = new Date(start.getTime() + subtask.estimated_mins * 60000);
      
      const gRes = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          summary: `Focus: ${subtask.name}`,
          description: 'Auto-scheduled by TaskPilot',
          start: { dateTime: start.toISOString() },
          end: { dateTime: end.toISOString() }
        })
      });
      
      const data = await gRes.json();
      res.json(data);
    } catch (error: any) {
      console.error('Calendar error:', error);
      res.status(500).json({ error: 'Calendar block failed' });
    }
  });

  // POST /api/prepare-submission/:taskId — prepare submission package
  app.post('/api/prepare-submission/:taskId', async (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const task = tasks.find(t => t.id === parseInt(req.params.taskId));
    if (!task) return res.status(404).json({ error: 'Task not found' });
    
    try {
      // 1. Generate Submission content via Gemini
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Task: ${task.name}, Deadline: ${task.deadline}, Student: Student`,
        config: {
          systemInstruction: 'You are a submission assistant. Generate submission email and checklist.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING, description: 'Email subject line' },
              body: { type: Type.STRING, description: 'Polite submission email body (3-4 sentences)' },
              checklist: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Pre-submission checklist (5 items)' },
              reminder: { type: Type.STRING, description: 'Reminder message for student' }
            },
            required: ['subject', 'body', 'checklist', 'reminder']
          }
        }
      });
      const generated = JSON.parse(response.text || '{}');
      
      // 2. Find file in Google Drive
      const dRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=name contains '${encodeURIComponent(task.name)}'`, {
        headers: { Authorization: token }
      });
      const dData = await dRes.json();
      const driveFile = dData.files && dData.files.length > 0 ? dData.files[0] : null;
      
      // 3. Create Draft in Gmail
      let emailText = `To: instructor@example.com\nSubject: ${generated.subject}\nContent-Type: text/plain; charset="UTF-8"\n\n${generated.body}`;
      if (task.file_url) {
        emailText += `\n\nAttached File: ${task.file_url}`;
      } else if (driveFile) {
        emailText += `\n\nAttached File (Drive): https://drive.google.com/file/d/${driveFile.id}/view`;
      }
      const raw = Buffer.from(emailText).toString('base64url');
      
      const mRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ message: { raw } })
      });
      const mData = await mRes.json();
      
      res.json({
        ...generated,
        driveFile,
        draftId: mData.id
      });
    } catch (error: any) {
      console.error('Prepare submission error:', error);
      res.status(500).json({ error: 'Failed to prepare submission' });
    }
  });

  // POST /api/hourly-reminder — generate and send an inspiring email via Gmail
  app.post('/api/hourly-reminder', async (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    try {
      const { localTime, timezone } = req.body;
      const currentTime = localTime || new Date().toString();
      const tzInfo = timezone ? ` in timezone ${timezone}` : '';
      
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `The user's current tasks are: ${JSON.stringify(tasks)}. The time is ${currentTime}${tzInfo}. Generate an inspiring explanation about the result they will get by doing these tasks, to be sent as an hourly email reminder. Keep it relatively short but engaging.`,
        config: {
          systemInstruction: 'You are an inspiring productivity coach. Create an engaging and encouraging reminder email.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING, description: 'Email subject line' },
              body: { type: Type.STRING, description: 'Email body content' }
            },
            required: ['subject', 'body']
          }
        }
      });
      
      const generated = JSON.parse(response.text || '{}');
      
      // Get user's email address
      const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
        headers: { Authorization: token }
      });
      let toEmail = 'me';
      if (profileRes.ok) {
        const profile = await profileRes.json();
        toEmail = profile.emailAddress || 'me';
      }

      const emailText = `To: ${toEmail}\nSubject: ${generated.subject}\nContent-Type: text/plain; charset="UTF-8"\n\n${generated.body}`;
      const raw = Buffer.from(emailText).toString('base64url');
      
      const mRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ raw })
      });
      if (!mRes.ok) {
        const errText = await mRes.text();
        console.error('Gmail API Error:', mRes.status, errText);
        throw new Error(`Gmail API failed: ${errText}`);
      }
      
      res.json({ success: true, message: 'Hourly reminder email sent!', subject: generated.subject });
    } catch (error: any) {
      console.error('Hourly reminder error:', error);
      res.status(500).json({ error: 'Failed to send hourly reminder' });
    }
  });

  // POST /api/chat
  app.post('/api/chat', async (req, res) => {
    try {
      const { messages, useMaps, tasks } = req.body;
      
      const config: any = {
        systemInstruction: `You are TaskPilot Assistant, an expert productivity coach. Here is the user's current task list:\n${JSON.stringify(tasks, null, 2)}\nUse this to help the user manage their work.`,
      };
      
      let model = 'gemini-3.1-flash-lite';
      
      if (useMaps) {
        model = 'gemini-3.1-flash-lite';
        config.tools = [{ googleMaps: {} }];
      } else {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
      }

      const response = await ai.models.generateContent({
        model,
        contents: messages,
        config
      });
      
      let reply = response.text;
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (chunks && useMaps) {
        // extract links
        const links = chunks.map((c: any) => c.maps?.uri).filter(Boolean);
        if (links.length > 0) {
          reply += `\n\n**Maps Links:**\n${links.map((l: string) => `- ${l}`).join('\n')}`;
        }
      }

      res.json({ text: reply });
    } catch (error: any) {
      console.error('Chat error:', error);
      res.status(500).json({ error: 'Failed to generate chat response' });
    }
  });

  const server = http.createServer(app);
  
  // WebSocket for Live API
  const wss = new WebSocketServer({ server });
  
  wss.on('connection', async (clientWs, req) => {
    if (req.url?.includes('/live')) {
      try {
        let session: any = null;
        
        clientWs.on("message", async (data) => {
          try {
            const parsed = JSON.parse(data.toString());
            
            if (parsed.setup && !session) {
              session = await ai.live.connect({
                model: "gemini-3.1-flash-live-preview",
                config: {
                  responseModalities: [Modality.AUDIO],
                  speechConfig: {
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
                  },
                  systemInstruction: `You are TaskPilot Assistant, a helpful productivity coach. The user's tasks are:\n${JSON.stringify(parsed.setup.tasks, null, 2)}`,
                },
                callbacks: {
                  onmessage: (message: LiveServerMessage) => {
                    const audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
                    if (audio) clientWs.send(JSON.stringify({ audio }));
                    if (message.serverContent?.interrupted) {
                      clientWs.send(JSON.stringify({ interrupted: true }));
                    }
                  },
                },
              });
              return; // done setting up
            }

            if (parsed.audio && session) {
              session.sendRealtimeInput({
                audio: { data: parsed.audio, mimeType: "audio/pcm;rate=16000" },
              });
            }
          } catch (e) {
            console.error('WS parse error', e);
          }
        });

        clientWs.on("close", () => {
          // session close
        });
      } catch (error) {
        console.error('Live connect error', error);
      }
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
