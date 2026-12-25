import { useRef, useState, type FormEvent } from 'react'
import { Artwork, Icon, formatTime, useSession, type Application, type Program } from './shared'
import './apply.css'

type Action = 'draft' | 'review' | 'delete' | 'withdraw'
type Field = 'title' | 'description' | 'amount'
type Issue = { field?: Field; message: string }

const rubles = new Intl.NumberFormat('ru-RU')

export function canStart(program: Program) {
  return ['open', 'upcoming', 'unknown'].includes(program.status)
}

export function intakeDate(program: Program) {
  // Some sources repeat a closed status in the period field without giving dates.
  if (program.status === 'closed' && !program.deadline && !/\d/.test(program.period ?? '')) return ''
  return program.dateLabel
}

function validate(
  program: Program,
  title: string,
  description: string,
  amount: string,
  action: Action,
): Issue | null {
  if (!title.trim()) return { field: 'title', message: 'Укажите название проекта.' }
  if (action === 'review' && description.trim().length < 20) {
    return { field: 'description', message: 'Добавьте описание проекта длиной от 20 символов.' }
  }
  if (!/^\d*$/.test(amount) || !Number.isSafeInteger(Number(amount))) {
    return { field: 'amount', message: 'Введите сумму целым числом в рублях.' }
  }
  const minimum = action === 'draft' ? 0 : 1
  if (program.max !== null && (Number(amount) < minimum || Number(amount) > program.max)) {
    return {
      field: 'amount',
      message: 'Укажите целое число от ' + minimum + ' до ' + rubles.format(program.max) + ' ₽.',
    }
  }
  return null
}

function ApplicationForm({ program, existing }: { program: Program; existing?: Application }) {
  const { user, mutate } = useSession()
  const available = canStart(program)
  const review = existing?.status === 'review'
  const [title, setTitle] = useState(existing?.title ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const [amount, setAmount] = useState(existing?.amount ? String(existing.amount) : '')
  const [issue, setIssue] = useState<Issue | null>(null)
  const [busy, setBusy] = useState<Action | null>(null)
  const confirmDelete = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)

  async function perform(action: Action) {
    if (busy || (!available && action === 'review')) return
    const normalized = amount.replace(/\s/g, '')
    const programId = program.id
    if (action === 'draft' || action === 'review') {
      const error = validate(program, title, description, normalized, action)
      if (error) {
        setIssue(error)
        if (error.field)
          form.current?.querySelector<HTMLElement>('[name="' + error.field + '"]')?.focus()
        return
      }
    }
    const startingRoute = location.hash
    setBusy(action)
    setIssue(null)
    try {
      if (action === 'withdraw' || action === 'delete') {
        await mutate('/applications/' + action, { programId })
      } else {
        await mutate('/applications', {
          programId,
          title: title.trim(),
          description: description.trim(),
          amount: Number(normalized),
          status: action,
        })
      }
      if (location.hash === startingRoute) location.hash = '#/applications'
    } catch (error) {
      setIssue({
        message:
          error instanceof Error ? error.message : 'Не удалось обновить заявку. Попробуйте ещё раз.',
      })
    } finally {
      setBusy(null)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (review) return
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    void perform(submitter?.getAttribute('name') === 'submit' ? 'review' : 'draft')
  }

  function fieldProps(field: Field) {
    return {
      name: field,
      id: 'apply-' + field,
      readOnly: review,
      'aria-invalid': issue?.field === field,
      'aria-describedby': issue?.field === field ? 'apply-error' : undefined,
    }
  }

  return (
    <main className="container program-detail apply-page">
      <a className="program-back" href={existing ? '#/applications' : '/program/' + program.id}>
        <Icon name="arrow_back" size={20} />
        {existing ? 'Мои заявки' : 'Условия программы'}
      </a>
      <div className="program-layout">
        <form
          className="program-panel apply-form"
          ref={form}
          onSubmit={onSubmit}
          noValidate
          onChange={() => setIssue(null)}
          aria-busy={!!busy}
        >
          <h1>{existing ? 'Заявка № ' + String(existing.id).padStart(4, '0') : 'Черновик заявки'}</h1>
          {existing && (
            <div className="application-status">
              <span data-status={existing.status}>{review ? 'Готова' : 'Черновик'}</span>
            </div>
          )}
          <p className="apply-notice">
            <Icon name="info" size={21} />
            <span>
              {!available && <strong>{program.statusText}. </strong>}
              {review
                ? 'Чтобы изменить готовую заявку, верните её в черновики.'
                : available
                  ? 'Заявка сохранится только в Grantbrain.'
                  : 'Можно только отредактировать или удалить черновик.'}{' '}
              Сервис не отправляет заявки организатору.
            </span>
          </p>
          <fieldset disabled={!!busy}>
            <label htmlFor="apply-title">Название проекта</label>
            <input
              {...fieldProps('title')}
              maxLength={120}
              required
              value={title}
              placeholder="Как называется ваш проект?"
              onChange={(event) => setTitle(event.target.value)}
            />
            <label htmlFor="apply-description">Описание проекта</label>
            <textarea
              {...fieldProps('description')}
              maxLength={4000}
              rows={5}
              value={description}
              placeholder="Опишите цель проекта, расходы и ожидаемый результат"
              onChange={(event) => setDescription(event.target.value)}
            />
            {!review && (
              <div className="apply-hint">
                <span>{available && 'От 20 символов для готовой заявки'}</span>
                <span>{description.length} / 4000</span>
              </div>
            )}
            <label htmlFor="apply-amount">Сумма финансирования, ₽</label>
            <input
              {...fieldProps('amount')}
              inputMode="numeric"
              maxLength={22}
              value={review ? (amount ? rubles.format(Number(amount)) : 'Не указана') : amount}
              placeholder={
                program.max === null ? 'Необязательно' : 'До ' + rubles.format(program.max) + ' ₽'
              }
              onChange={(event) => setAmount(event.target.value)}
            />
          </fieldset>
          {issue && (
            <p id="apply-error" className="apply-error" role="alert">
              {issue.message}
            </p>
          )}
          {review ? (
            <button
              type="button"
              className="secondary"
              name="withdraw"
              disabled={!!busy}
              onClick={() => void perform('withdraw')}
            >
              {busy ? 'Сохраняем…' : 'Вернуть в черновики'}
            </button>
          ) : (
            <div className="apply-actions">
              <button
                className={available ? 'secondary' : 'primary'}
                type="submit"
                name="save"
                disabled={!!busy}
              >
                {busy === 'draft' ? 'Сохраняем…' : 'Сохранить черновик'}
              </button>
              {available && (
                <button className="primary" type="submit" name="submit" disabled={!!busy}>
                  {busy === 'review' ? 'Сохраняем…' : 'Завершить подготовку'}
                  <Icon name="arrow_forward" size={21} />
                </button>
              )}
            </div>
          )}
          {existing && !review && (
            <button
              className="apply-delete"
              type="button"
              name="delete"
              disabled={!!busy}
              onClick={() => confirmDelete.current?.showModal()}
            >
              Удалить черновик
            </button>
          )}
        </form>
        <aside className="program-panel apply-info">
          <div className="apply-art">
            <Artwork index={program.index} />
          </div>
          <div className="apply-summary">
            <h2>{program.title}</h2>
            <p>
              {program.type} {program.amount}
            </p>
            <p>
              {program.statusText}
              {program.deadlineAt
                ? ' · До ' + formatTime(program.deadlineAt) + ' мск'
                : intakeDate(program) && ' · ' + program.dateLabel}
            </p>
            <div className="apply-links">
              <a href={'/program/' + program.id}>
                Условия программы <Icon name="arrow_forward" size={19} />
              </a>
              <a href={program.url} target="_blank" rel="noopener noreferrer">
                Первоисточник <Icon name="arrow_forward" size={19} />
              </a>
              {program.secondary && (
                <a href={program.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {program.sourceName} <Icon name="arrow_forward" size={19} />
                </a>
              )}
            </div>
            <div className="apply-applicant">
              <h3>Заявитель</h3>
              <p>{user?.name}</p>
              {user?.company && <p>{user.company}</p>}
              <p>{user?.email}</p>
            </div>
          </div>
        </aside>
      </div>
      <dialog ref={confirmDelete} className="apply-dialog" aria-labelledby="delete-heading">
        <strong id="delete-heading">Удалить черновик?</strong>
        <p>Восстановить черновик «{existing?.title}» после удаления не получится.</p>
        <div>
          <button type="button" className="secondary" onClick={() => confirmDelete.current?.close()}>
            Отмена
          </button>
          <button
            type="button"
            name="confirm-delete"
            onClick={() => {
              confirmDelete.current?.close()
              void perform('delete')
            }}
          >
            Удалить
          </button>
        </div>
      </dialog>
    </main>
  )
}

export function Apply({ program }: { program: Program }) {
  const { user, applications } = useSession()
  if (!user) return null
  const existing = applications.find((item) => item.programId === program.id)
  if (!existing && !canStart(program)) {
    return (
      <main className="container program-detail apply-page">
        <section className="program-panel apply-unavailable">
          <Icon name="info" size={40} />
          <h1>Создание черновика недоступно</h1>
          <h2>{program.title}</h2>
          <h3>{program.statusText}</h3>
          <a href={'/program/' + program.id} className="secondary">
            К программе <Icon name="arrow_forward" size={20} />
          </a>
        </section>
      </main>
    )
  }
  return <ApplicationForm key={user.id + '-' + program.id} program={program} existing={existing} />
}
