import { useState, useCallback } from 'react';

export interface LogEntry {
  id: number;
  timestamp: Date;
  message: string;
}

export function useDebugLog() {
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const addLog = useCallback((message: string) => {
    setLogs(prev => [...prev, { id: Date.now() + Math.random(), timestamp: new Date(), message }]);
  }, []);

  return { logs, addLog };
}
