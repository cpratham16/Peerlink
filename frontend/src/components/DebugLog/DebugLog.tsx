import React, { useEffect, useRef } from 'react';
import type { LogEntry } from '../../hooks/useDebugLog';
import styles from './DebugLog.module.css';

interface DebugLogProps {
  logs: LogEntry[];
}

export function DebugLog({ logs }: DebugLogProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <div className={styles.logPanel} ref={scrollRef}>
      {logs.map(log => (
        <div key={log.id} className={styles.logEntry}>
          <span className={styles.timestamp}>
            [{log.timestamp.toLocaleTimeString([], { hour12: false })}]
          </span>
          <span className={styles.message}>&gt; {log.message}</span>
        </div>
      ))}
      {logs.length === 0 && (
        <div className={styles.empty}>Waiting for events...</div>
      )}
    </div>
  );
}
