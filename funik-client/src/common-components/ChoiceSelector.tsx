import { cn } from '@/lib/utils'

type ChoiceSelectorProps<T extends string> = {
    /** Accessible name for the group, e.g. "Game mode". */
    label: string
    options: Record<T, { label: string, description: string }>
    value: T
    onChange: (value: T) => void
    disabled?: boolean
}

/** A row of large radio cards, each with a title and a one-line description. */
function ChoiceSelector<T extends string>({ label, options, value, onChange, disabled = false }: ChoiceSelectorProps<T>) {
    return (
        <div role="radiogroup" aria-label={label} className='grid grid-cols-2 gap-2'>
            {(Object.keys(options) as T[]).map((key) => {
                const selected = key === value
                return (
                    <button
                        key={key}
                        type='button'
                        role='radio'
                        aria-checked={selected}
                        disabled={disabled}
                        onClick={() => onChange(key)}
                        className={cn(
                            'flex flex-col gap-1 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50',
                            selected
                                ? 'border-primary bg-primary/10 shadow-[0_0_20px_-8px_var(--primary)]'
                                : 'border-border bg-background/40 hover:border-primary/60'
                        )}
                    >
                        <span className='font-display text-xs font-bold tracking-wider uppercase'>{options[key].label}</span>
                        <span className='text-xs leading-snug text-muted-foreground'>{options[key].description}</span>
                    </button>
                )
            })}
        </div>
    )
}

export default ChoiceSelector
