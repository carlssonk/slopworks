import { errorMessage } from './errors'
import { repositories as projectRepos, type State } from './model'
import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, FolderGit2, LoaderCircle, RefreshCw } from 'lucide-react'
import { Input } from './components/ui/input'
import { Button } from './components/ui/button'
import { request } from './request'

type Props = {
  state: State
  disabled: boolean
  select: (path: string) => void
}

export function RepositoryPicker({ state, disabled, select }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [repositories, setRepositories] = useState<string[]>()
  const [error, setError] = useState('')
  const [version, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(true)
  const [index, highlight] = useState(-1)
  const connected = new Set(state.projects.flatMap(projectRepos).map((p) => p.path.toLowerCase()))
  const available = (name: string) => !connected.has(name.toLowerCase())
  const matches = (repositories ?? []).filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const active = open && index >= 0 ? matches[index] : undefined
  const loading = !repositories && !error
  useEffect(() => {
    const controller = new AbortController()
    request<{ repositories: string[] }>('projects/repositories', undefined, controller.signal)
      .then(({ repositories }) => {
        if (!controller.signal.aborted) setRepositories(repositories)
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(e))
      })
    return () => controller.abort()
  }, [version])
  useEffect(() => {
    const match = repositories?.find((name) => name.toLowerCase() === query.trim().toLowerCase())
    select(match && available(match) ? match : '')
  }, [repositories, query, state.projects, select])
  useEffect(() => {
    if (active) document.getElementById(id + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, active, id])
  function choose(name: string) {
    if (disabled || !available(name)) return
    setQuery(name)
    select(name)
    highlight(-1)
    setOpen(false)
  }
  return (
    <div className="grid gap-2 min-w-0">
      <div className="between">
        <label htmlFor={id} className="text-sm font-semibold">
          GitHub repository
        </label>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled || loading}
          onClick={() => {
            setRepositories(undefined)
            setError('')
            setQuery('')
            select('')
            highlight(-1)
            setOpen(true)
            refresh((v) => v + 1)
            input.current?.focus()
          }}
        >
          <RefreshCw size={14} />
          Refresh
        </Button>
      </div>
      <div className="relative">
        <Input
          autoFocus
          autoComplete="off"
          id={id}
          ref={input}
          role="combobox"
          aria-controls={id + '-list'}
          aria-expanded={open && matches.length > 0}
          aria-autocomplete="list"
          aria-activedescendant={active ? id + '-' + index : undefined}
          disabled={disabled}
          className="pr-10"
          placeholder="Search by owner or repository"
          value={query}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
            highlight(-1)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setOpen(true)
              const step = e.key === 'ArrowDown' ? 1 : -1
              for (let i = 1; i <= matches.length; i++) {
                const n =
                  ((index < 0 && step < 0 ? 0 : index) + step * i + matches.length) % matches.length
                if (available(matches[n])) {
                  highlight(n)
                  break
                }
              }
            } else if (e.key === 'Enter' && open) {
              const name =
                active ?? (matches.length === 1 && available(matches[0]) ? matches[0] : undefined)
              if (name) {
                e.preventDefault()
                choose(name)
              }
            } else if (e.key === 'Escape' && open) {
              e.preventDefault()
              setOpen(false)
              highlight(-1)
            }
          }}
        />
        {loading ? (
          <LoaderCircle
            aria-label="Loading repositories"
            className="spin absolute right-3 top-1/2 -translate-y-1/2"
            size={16}
          />
        ) : (
          <button
            type="button"
            aria-label="Toggle repositories"
            className="absolute inset-y-0 right-0 px-3"
            disabled={disabled}
            onClick={() => {
              setOpen(!open)
              highlight(-1)
              input.current?.focus()
            }}
          >
            <ChevronDown size={16} />
          </button>
        )}
      </div>
      {error && (
        <p className="profile-error" role="alert">
          {error}
        </p>
      )}
      <div
        id={id + '-list'}
        role="listbox"
        aria-label="Repositories"
        hidden={!open || !matches.length}
        className="rounded-lg border border-border max-h-[min(34dvh,260px)] overflow-y-auto"
      >
        {matches.map((name, i) => (
          <div
            key={name}
            id={id + '-' + i}
            role="option"
            aria-selected={active === name}
            aria-disabled={!available(name)}
            className="flex items-center gap-2 p-3 text-sm cursor-pointer hover:bg-accent aria-selected:bg-accent aria-disabled:cursor-default aria-disabled:text-muted-foreground"
            onClick={() => choose(name)}
          >
            <FolderGit2 size={16} className="shrink-0" />
            <span className="break-all">{name}</span>
            {!available(name) && (
              <span className="ml-auto flex items-center gap-1 text-xs">
                <Check size={14} />
                Connected
              </span>
            )}
          </div>
        ))}
      </div>
      {repositories && !matches.length && (
        <p role="status">
          {repositories.length ? 'No matching repositories.' : 'No repositories available.'}
        </p>
      )}
      {state.githubApp && (
        <p>
          Missing a repository?{' '}
          <a
            className="underline"
            href="https://github.com/settings/installations"
            target="_blank"
            rel="noreferrer"
          >
            Manage GitHub App access
          </a>
          , then refresh.
        </p>
      )}
    </div>
  )
}
