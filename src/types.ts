export interface UserProfile {
  phone: string;
  email: string;
  status: 'student' | 'company' | '';
  companyName?: string;
  companyRole?: string;
  collegeName?: string;
  rollNo?: string;
}

export interface Subtask {
  id: number;
  name: string;
  estimated_mins: number;
  completed: boolean;
  order: number;
}

export interface Task {
  id: number;
  name: string;
  deadline: string;
  status: 'on-track' | 'at-risk' | 'crisis';
  completion_pct: number;
  raw_input: string;
  file_url?: string;
  subtasks: Subtask[];
  completed_at?: string;
  dependencies?: number[];
}
