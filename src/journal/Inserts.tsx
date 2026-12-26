import { useState } from 'react'

type Sheet = { caption: string; rows: [string, string][] }
const sheets: Record<string, Sheet> = {
  'kak-nayti-podderzhku': {
    caption: 'С чего начать поиск',
    rows: [
      ['Есть конкретная закупка', 'Проверьте, разрешено ли оплачивать оборудование и когда можно подписать договор.'],
      ['Уже понесли расходы', 'Найдите отбор на возмещение затрат. Сравните даты платежей с нужным периодом.'],
      ['Банку не хватает залога', 'Уточните в гарантийной организации своего региона, работает ли она с этим банком.'],
    ],
  },
  'zaem-frp-na-oborudovanie': {
    caption: 'Две региональные программы ФРП Челябинской области',
    rows: [
      ['«Проекты развития»', 'Заём от 5 до 50 млн ₽ при бюджете проекта от 6,25 млн ₽.'],
      ['«Модернизация»', 'Заём от 10 до 100 млн ₽ при бюджете проекта от 12,5 млн ₽.'],
      ['Обе программы', 'Софинансирование от 20% бюджета проекта. Остальные требования различаются.'],
    ],
  },
  'dokumenty-na-subsidiyu': {
    caption: 'Как восстановить историю покупки',
    rows: [
      ['О чём договорились', 'Договор и спецификация. Найдите точное наименование и стоимость позиции.'],
      ['Что получили', 'Акт или накладная. Сверьте количество и дату приёмки.'],
      ['Сколько заплатили', 'Платёжное поручение и выписка. Проверьте сумму, назначение и получателя.'],
    ],
  },
  'grant-dlya-startapa': {
    caption: 'Материалы для первой встречи команды',
    rows: [
      ['Есть гипотеза', 'Сформулируйте технический вопрос и предложите опыт, который даст ответ.'],
      ['Работает прототип', 'Соберите результаты испытаний. Отделите готовые функции от планируемых.'],
      ['Есть первые заказчики', 'Покажите, что уже купили и какие доработки потребуются для следующей поставки.'],
    ],
  },
  'smeta-granta': {
    caption: 'Три сверки сметы',
    rows: [
      ['По этапам', 'У каждой закупки есть задача и срок в календарном плане.'],
      ['По видам расходов', 'Итог по каждой категории укладывается в её собственный лимит.'],
      ['По источникам', 'Средства гранта и вклад команды разделены. Один расход не учтён дважды.'],
    ],
  },
  'elektronnyy-byudzhet': {
    caption: 'Что сохранить после отправки',
    rows: [
      ['В карточке заявки', 'Статус, регистрационный номер, дату и время подачи.'],
      ['В папке проекта', 'Итоговую версию формы и те приложения, которые ушли организатору.'],
      ['В календаре', 'Дату проверки сообщений и крайний срок ответа, если организатор запросил уточнения.'],
    ],
  },
}
const prompts: Record<string, [string, string]> = {
  'lgotnyy-lizing': ['Вопрос лизинговой компании', 'Пришлите, пожалуйста, график с датами платежей, условия выкупа и проект договора. Отдельно укажите, какие суммы нужно внести до передачи оборудования и какие обязательные расходы не включены в график.'],
  'pravila-otbora': ['Если на сайте указаны разные сроки', 'Подскажите, пожалуйста, какое объявление о приёме заявок действует для этого отбора? В календаре и приложении указаны разные даты. Пришлите ссылку на последнюю редакцию и уточните время окончания приёма с часовым поясом.'],
  'studencheskiy-startap': ['Вопрос для репетиции защиты', 'Какая часть разработки уже существовала в лаборатории, что вы сделали сами и какой результат сможет проверить человек за пределами университета?'],
  'akselerator': ['Что спросить у организатора', 'Кто из команды должен присутствовать на встречах? Какие занятия требуют личного участия и сколько времени обычно занимают задания между встречами? Можно ли посмотреть расписание прошлого потока?'],
  'modernizatsiya-proizvodstva': ['Вопрос руководителю цеха', 'Если завтра на этом участке появится новый станок, какая операция начнёт ограничивать выпуск? Сколько готовых изделий мы сможем отгружать после всех остальных операций?'],
}

function Question({ caption, text }: { caption: string; text: string }) {
  const [result, setResult] = useState('')
  return <figure className="story-question">
    <figcaption>{caption}</figcaption>
    <blockquote>{text}</blockquote>
    <button onClick={async () => {
      try {
        await navigator.clipboard.writeText(text)
        setResult('Текст скопирован')
      } catch { setResult('Выделите и скопируйте текст выше') }
    }}>Скопировать вопрос</button>
    <span role="status">{result}</span>
  </figure>
}

function Contribution() {
  const [amount, setAmount] = useState('')
  const [share, setShare] = useState('')
  const [base, setBase] = useState('budget')
  const value = Number(amount.replace(/\s/g, ''))
  const rate = Number(share)
  const valid = /^[0-9 ]+$/.test(amount) && /^\d{1,2}$/.test(share) &&
    Number.isSafeInteger(value) && value > 0 && value <= 1e12 &&
    Number.isInteger(rate) && rate > 0 && rate < 100
  const denominator = base === 'budget' ? 100 - rate : 100
  const rub = new Intl.NumberFormat('ru-RU').format
  return <figure className="story-calc">
    <figcaption>Расчёт минимального взноса</figcaption>
    <label>Размер поддержки в рублях
      <input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} maxLength={17} />
    </label>
    <label>Взнос в процентах
      <input inputMode="numeric" value={share} onChange={e => setShare(e.target.value)} maxLength={6} />
    </label>
    <label>От чего считают долю
      <select value={base} onChange={e => setBase(e.target.value)}>
        <option value="budget">От бюджета проекта</option>
        <option value="support">От размера поддержки</option>
      </select>
    </label>
    <output aria-live="polite">{valid ? 'Взнос от ' + rub(Math.ceil(value * rate / denominator)) + ' ₽'
      : 'Введите целую сумму в рублях до 1 трлн и процент от 1 до 99 без дробной части.'}</output>
    <small>Расчёт для двух источников финансирования с округлением взноса вверх до рубля. Лимиты и допустимые расходы уточните в положении.</small>
  </figure>
}

export function Insert({ slug }: { slug: string }) {
  if (slug === 'sofinansirovanie') return <Contribution />
  const question = prompts[slug]
  if (question) return <Question caption={question[0]} text={question[1]} />
  const sheet = sheets[slug]
  return sheet && <figure className="story-sheet">
    <figcaption>{sheet.caption}</figcaption>
    <dl>{sheet.rows.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
  </figure>
}
