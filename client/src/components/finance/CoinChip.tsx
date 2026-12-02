import styles from './CoinChip.module.css'

/** An amount of coins in the yellow pill of the screens. */
export function CoinChip({ coins }: { coins: number }) {
  return (
    <span className={styles.chip}>
      <span className={styles.mark} aria-hidden="true">
        $
      </span>
      {coins} C
    </span>
  )
}
