import { Sun, Moon } from '../Icons';
import styles from './ThemeToggle.module.css';

export function ThemeToggle({ theme, toggleTheme }: { theme: 'light' | 'dark'; toggleTheme(): void }) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button className={styles.toggle} type="button" onClick={toggleTheme}
      aria-label={'Switch to ' + next + ' theme'} title={'Switch to ' + next + ' theme'}>
      {next === 'light' ? <Sun size={19} /> : <Moon size={19} />}
    </button>
  );
}
