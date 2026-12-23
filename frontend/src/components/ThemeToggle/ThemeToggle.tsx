import styles from './ThemeToggle.module.css';

export const ThemeToggle = ({ theme, toggleTheme }: { theme: 'light' | 'dark', toggleTheme: () => void }) => {
  return (
    <button className={styles.toggle} onClick={toggleTheme} aria-label="Toggle theme">
      {theme === 'dark' ? (
        <><span>☀️</span> Light Mode</>
      ) : (
        <><span>🌙</span> Dark Mode</>
      )}
    </button>
  );
};
