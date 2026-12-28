"""Extract facts from text exports of public GISP measure pages and their linked tabs.
Usage: python3 scripts/gisp-facts.py <directory of JSON arrays> <catalog API JSON> > facts.jsonl
Each input page is {u: URL, seen: ISO UTC, lines: [text lines including headings]}.
Only canonical GISP addresses already present in the catalog can be joined.
"""
import collections, datetime as dt, hashlib, json, pathlib, re, sys
from decimal import Decimal

TABS = {'requirement':'Требования', 'document':'Необходимые документы',
        'stage':'Порядок получения меры', 'events':'Конкурсные события', 'pdf':'Скачать условия'}
GIST = re.compile(r'https://(?:portfolio\.)?gisp\.gov\.ru/nmp/measure/(\d+)(?:/(document|stage|events|pdf|requirement))?/?$')

def read(folder, items):
    pages = collections.defaultdict(dict)
    for f in sorted(folder.glob('*.json')):
        for p in json.loads(f.read_text()):
            match = GIST.fullmatch(p.get('u',''))
            if not match or not p.get('lines'): continue
            key = 'https://gisp.gov.ru/nmp/measure/'+match[1]
            if key not in items: continue
            tab = match[2] or 'main'
            previous = pages.get(key,{}).get(tab)
            if previous and ('portfolio.' in p['u'] or previous['seen']>p['seen'] and 'portfolio.' not in previous['u']): continue
            lines = [re.sub(r'\s+',' ',re.sub(r'^L\d+(?:@P\d+)?:\s*','',line)).strip() for line in p['lines']]
            lines = [l for l in lines if l and l!='•']
            title = next((l[2:] for l in lines if l.startswith('# ')), '') if tab!='pdf' else ' '.join(lines[:6])
            sig = lambda s:re.sub(r'\W','',s.lower().replace('ё','е'))[:36]
            a,b=sig(title),sig(items[key]['title'])
            # Reviewed name variants (abbreviation, duplicated preposition, renamed regional fund).
            variants={'12448425':'займывцеляхреализациигосударственнойпрограммы', '12449311':'участиеввыставочноярмарочных',
                      '12448916':'организацияучебнопроизводственногоцентра','12446932':'повышениепроизводительноститруда',
                      '12446930':'финансированиеапк'}
            variant=variants.get(match[1])
            if variant and all(variant in re.sub(r'\W','',t.lower()) for t in [title,items[key]['title']]): a=b
            if not (a and b and (a.startswith(b) or b.startswith(a))):
                print('Check identity',key,tab,title[:50],file=sys.stderr)
                continue
            pages[key][tab] = dict(url=p['u'],seen=p['seen'],lines=lines,sha256=hashlib.sha256('\n'.join(lines).encode()).hexdigest())
    return pages

def segment(lines, start, stop=r'^## '):
    for i,l in enumerate(lines):
        if re.search(start,l,re.I):
            end=next((j for j in range(i+1,len(lines)) if re.search(stop,lines[j],re.I)),len(lines))
            return lines[i+1:end]
    return []

def clean(s):
    s=re.sub(r'【\d+†([^†】]*)(?:†[^】]+)?】',r'\1',s)
    return re.sub(r'^[ •*\-–—]+','',s).replace('[Input]','').strip()

def brief(paragraph,n=19):
    s=clean(paragraph)
    if not s or re.search(r'http|www\.|@|【|^#|^\d+[.)]?$|<[^>]+>',s,re.I):return ''
    s=re.sub(r'^(?:\d+|[а-я])[.)] +','',s)
    chunks=re.split(r'(?<=[.!?;])\s+(?=[А-ЯЁ0-9])',s)
    s=chunks[0]
    if len(s.split())>n:
        options=[s[:m.start()] for m in re.finditer(r', (?:в (?:том числе|рамках|целях|соответствии)|для |направлен|осуществ|котор|связан|зарегистр|реализу)|[;:(]',s) if 6<=len(s[:m.start()].split())<=n]
        if not options:return ''
        s=options[-1]
    if re.search(r'(?: ст| ч| п| пп|в т|в т.ч|прил|см| т| не| от| или| на| за| в| с| к| под| по|[ (:])\.?$|^Скачать|^Для участия в отборе[.:]?$',s,re.I):return ''
    if len(s)<15 or s.count('(')!=s.count(')') or s.count('«')!=s.count('»') or s.endswith((':',',','-','–','—')):return ''
    return s[0].upper()+s[1:].rstrip(' ;.')+'.'

def uniq(values):return list(dict.fromkeys(x for x in values if x))

def field(ls,key):
    return next((l.split('|',1)[-1].strip() for l in ls if l.startswith(key) and '|' in l),'')
def sublist(ls,key):
    vs = segment(ls,'^'+key+r'\s*\|',r'^(?!\* )')
    return uniq([re.sub(r' \(.*','',clean(v)) for v in vs if clean(v) not in ['Другое','Не указано','Не определено']])

def classify(s,patterns):
    return [name for term,name in patterns if re.search(term,s,re.I)]

# These are topics appearing in the programme text, never inferred from an industry or region.
topics = [
 (r'модернизаци\w* (?:производ|оборудован)','модернизация производства'),
 (r'(?:приобретени|покупк|закупк)\w*\s+(?:нового |промышленного |технологического )*оборудован','закупка оборудования'),
 (r'комплектующ\w+ издел','комплектующие изделия'),(r'производительност\w* труда','производительность труда'),
 (r'лизинг','лизинг'),(r'пополнени\w+ оборотн','пополнение оборотных средств'),
 (r'выставочн|выставк','участие в выставках'),(r'бизнес[- ]мисси','бизнес-миссии'),
 (r'экспортн\w+ контракт','экспортные контракты'),(r'товарны\w+ знак','товарные знаки'),
 (r'сертификаци','сертификация'),(r'инжиниринг','инжиниринг'),
 (r'прототип','прототипирование'),(r'НИОКР|научно-исследовательск','исследования и разработки'),
 (r'технологическ\w+ присоединени','подключение к инфраструктуре'),
 (r'аренд\w* земельн','аренда земли'),(r'налог\w* на имуществ','налог на имущество'),
 (r'налог\w* на прибыл','налог на прибыль'),(r'налогов\w+ вычет','налоговый вычет'),
 (r'оплат\w* труда','оплата труда'),(r'повышени\w+ квалификаци','повышение квалификации'),
 (r'транспортировк','транспортировка'),(r'страхов\w+ взнос','страховые взносы'),
 (r'промышленн\w+ робот','промышленная робототехника'),(r'программно\w+ обеспечен','программное обеспечение'),
 (r'сырь[яеё] и материал','сырьё и материалы'),(r'субсидировани\w+ процентн|уплату процент','проценты по кредиту'),
 (r'проектно-сметн','проектно-сметная документация'),(r'оборотн\w+ капитал','оборотный капитал'),
 (r'цифровизаци','цифровизация'),(r'защит\w+ прав на','защита прав'),
 (r'обучени\w* (?:работник|сотрудник|персонал)','обучение сотрудников'),
]
doc_types=[
 (r'\\bИНН\\b','ИНН'),(r'\\bОГРН\\b','ОГРН'),(r'\\bОГРНИП\\b','ОГРНИП'),(r'сертификат\\w* соответстви','сертификат соответствия'),
 (r'заявлени\\w* (?:о |на )','заявление'),(r'деклараци\\w* о соответствии','декларация о соответствии'),
 (r'пояснительн\\w* записка','пояснительная записка'),(r'налогов\\w* деклараци','налоговая декларация'),
 (r'сч[её]т[- ]фактур','счета-фактуры'),(r'договор\\w* аренды','договор аренды'),
 (r'техничеcкое задание|техническое задание','техническое задание'),
 (r'заявл[её]ни|заявк[ауи]|заявок','заявка'),(r'анкет','анкета'),(r'резюме проекта','резюме проекта'),
 (r'бизнес[- ]план','бизнес-план'),(r'финансов\w+ модел','финансовая модель'),
 (r'учредительн','учредительные документы'),(r'правоустанавлив','правоустанавливающие документы'),
 (r'бухгалтерск\w+ (?:\(финансов\w+\) )?отч[её]тност','бухгалтерская отчётность'),
 (r'бухгалтерск\w+ баланс','бухгалтерский баланс'),(r'выписк\w* из (?:ЕГРЮЛ|единого государственного реестра юридических лиц)','выписка из ЕГРЮЛ'),
 (r'выписк\w* из ЕГРИП','выписка из ЕГРИП'),(r'справк\w* (?:налогов|об исполне|об отсутстви\w+ задолжен)','справка о расчётах с бюджетом'),
 (r'полномочи\w+ (?:лица|руковод|представ)','подтверждение полномочий'),(r'доверенност','доверенность'),
 (r'предложени\w+ (?:заявителя )?по обеспечени','предложение по обеспечению займа'),
 (r'расч[её]т (?:размера )?субсиди','расчёт субсидии'),(r'смет[аыу]','смета расходов'),
 (r'плат[её]жн\w+ поручени','платёжные поручения'),(r'лизинг\w+ договор|договор\w* (?:финансовой аренды |лизинга)','договор лизинга'),
 (r'описани\w+ (?:инвестиционного )?проекта','описание проекта'),(r'согласие на обработк','согласие на обработку данных'),
 (r'устав(?:а| |$)','устав'),(r'календарн\w+ план','календарный план'),(r'сопроводительн\w+ письм','сопроводительное письмо'),
 (r'технико-экономическ\w+ обоснован','технико-экономическое обоснование'),(r'копи\w+ паспорт','копия паспорта'),
 (r'коммерческ\w+ предложен','коммерческие предложения'),(r'презентаци','презентация'),
]

def finance(raw):
    s=' '.join(clean(l) for l in raw).lower().replace('ё','е')
    term = r'(?:сумма|размер|лимит) (?:предоставляемого )?(?:микро)?(?:за[йе]ма|кредита|субсидии|финансирования|поручительства)'
    n=r'(?:\d{1,3}(?: \d{3})+|\d+)(?:[,.]\d+)?'
    unit=r'(?:млн|млрд|тыс)\.?'
    cur=r'(?:руб(?:лей|ля)?\.?|₽)'
    money = r'(?:максимальн(?:ая|ый) )?'+term+r'\s*[:–—-]?\s*(?:составляет )?(?:(?:от )?('+n+r')\s*('+unit+r')?\s*(?:'+cur+r')?\s*(?:до|[-–—])\s*|(?:до|не более|не превышает|не выше) )('+n+r')\s*('+unit+r')?\s*'+cur
    amounts=set()
    def scale(v,k):return Decimal(v.replace(',','.').replace(' ',''))*{'млрд':10**9,'млн':10**6,'тыс':10**3,'':1}[(k or '').strip('.')]
    for m in re.finditer(money,s):
        a,x,b,y=m.groups()
        lower=scale(a,x or y) if a else 0
        limit=scale(b,y)
        if 10000<=limit<=10**11 and limit>lower and limit==int(limit) and not re.match(r'\s*(?:за |на 1 |на один |в (?:месяц|день))',s[m.end():]):
            amounts.add((int(lower),int(limit)))
    amount=None
    terms=[]
    if len(amounts)==1:
        lower,amount=amounts.pop()
        fmt=lambda z:f'{z:,}'.replace(',',' ')+' ₽'
        terms.append(('От '+fmt(lower)+' ' if lower else '')+('до ' if lower else 'До ')+fmt(amount))
    for pattern,name in [
        (r'срок (?:предоставления )?(?:микро)?(?:за[йе]ма|кредита|финансирования)\s*[:–—-]?\s*((?:(?:не более|до|от) )?\d+(?: (?:до|[-–—]) \d+)? (?:лет|год[а]?|месяц(?:а|ев)?))','Срок финансирования'),
        (r'(?:общий |минимальный )?бюджет проекта\s*[:–—-]?\s*((?:от |не менее |≥ ?)[\d., ]{1,12}(?:млн|тыс|млрд))','Бюджет проекта'),
        (r'софинансирование (?:со стороны заявителя[^;%]{0,80}?)?[\s–—:-]*((?:не менее|от|≥)\s*\d+(?:[.,]\d+)?\s*%) (?:от )?(?:общего )?(?:бюджета|стоимости) проекта','Софинансирование от бюджета проекта'),
    ]:
        found=uniq(re.findall(pattern,s))
        if len(found)==1:terms.append(name+' — '+found[0]+(' ₽' if 'бюджет проекта'==name.lower() else ''))
    rates=uniq(re.findall(r'(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s*% годовых',s))
    if rates and len(rates)<=5 and not re.search(r'ключев[а-я]* ставк|за каждого трудоустроенного|например|в качестве примера',s) and re.search(r'за[йе]м|кредит|процентн\w+ ставк',s) and 'ключевой ставк' not in s and not re.search(r'снижен\w* на \d+\s*% годовых',s):
        if set(rates)=={'3','5'} and re.search(r'5\\s*% годовых.{0,8}базов',s) and re.search(r'3\\s*% годовых при (?:предоставлении )?банковской гарантии',s):
            terms.append('Базовая ставка — 5% годовых. При соответствующей условиям фонда банковской гарантии — 3% годовых')
        else:terms.append('В условиях указаны годовые ставки — '+', '.join(v+'%' for v in rates))
    return amount,'. '.join(terms)+('.' if terms else '')

def extracts(item,parts):
    def get(tab):return parts.get(tab,{}).get('lines',[])
    ls=get('main')
    basic=ls or next(iter(parts.values()))['lines']
    pdf=get('pdf')
    card=item['url']
    url=parts.get('main',next(iter(parts.values())))['url']
    header=next((l[2:] for l in ls if l.startswith('# ')),item['title'])
    op=next((basic[i+1] for i,l in enumerate(basic[:-1]) if l.endswith('Администратор меры поддержки')),None)
    purpose=segment(ls,'^## Назначение') or segment(pdf,'^Назначение$','^Характеристики меры')
    benefit=segment(ls,'^## Что вы можете') or segment(pdf,'^Что вы можете получить','^(?:Требования|Дополнительная|Необходимые|Порядок|Контакты|НПА)')
    info=segment(ls,'^## Дополнительная')
    if not ls and pdf:purpose=[' '.join(purpose)]
    req=segment(get('requirement'),r'^## (?:Подтверждается|Требования)',r'^## Информация') or segment(pdf,'^Требования к заявителю','^(?:Необходимые|Порядок|Контакты|НПА)')
    docs=segment(get('document'),r'Скачать условия】',r'^## Информация')
    if not docs:docs=segment(get('document'),r'^## ',r'^## Информация|^### Контакты')
    if not docs:docs=segment(pdf,r'^Необходимые документы для|^Документы:?$','^(?:Контакты|НПА|Порядок)')
    if docs and docs[0]=='предоставления меры поддержки':docs=docs[1:]
    docs=[x for x in docs if not re.match(r'^(?:Документы:?|для получения субсидии:?|для участия в отборе:?|для участия в конкурсе:?|для получения поддержки)$',x,re.I)]
    steps=[clean(l.split('### ')[-1]) for l in get('stage') if l.startswith('*') and '### ' in l]
    steps=uniq([re.sub(r'^\d+[.)] ','',l).strip(' .,') for l in steps if len(l)<68 and not re.search(r'http|@|【',l)])
    alltext=' '.join(purpose+benefit)
    topicsFound=classify(alltext,topics)
    support=field(ls,'Тип меры').split(' (')[0]
    if support=='Консультационная':support='Консультационная поддержка'
    frequency=field(ls,'Регулярность')
    if not frequency:frequency=next((pdf[i+1] for i,x in enumerate(pdf[:-1]) if x.startswith('Регулярность оказания')),None)
    if not frequency and 'На регулярной основе' in basic[:12]:frequency='на регулярной основе'
    if frequency and not re.search(r'регулярной|год|ежемесячно|ежеквартально|единоразово|ежегодно',frequency):frequency=None
    npa=next((clean(l)[4:] for l in basic if clean(l).startswith('НПА ') and '【' not in l and len(l)<100 and '#' not in l),None)
    legal=field(ls,'Полное наименование НПА')
    if legal:
        short=re.split(r'\s+[«"](?:Об |О |об |о )|\s+(?:Об утверждении|О предоставлении)',legal,1,re.I)[0].strip()
        if len(short.split())<=15 and 12<=len(short)<=142 and not re.search('http|【|†|[|@]|<',short) and short.count('«')==short.count('»') and re.search(r'\d{2}[./]\d{2}[./]20\d{2}|№|\d{4} года',short):
            npa=short
    # Publish an institution's general inbox only, never named contacts.
    contacts=' '.join(segment(basic,r'^### Контакты',r'^##'))
    emails=uniq(re.findall(r'(?<![\w.\-])(?:office|info|mail|frp|priem|fond|support|common|reception|msp|contact|export|frp\d+|fond\d+)@[a-z0-9.-]+\.[a-z]{2,10}(?![\w-])',contacts.lower()))
    contact=emails[0] if len(emails)==1 and not emails[0].endswith(('@mail.ru','@yandex.ru','@gmail.com','@bk.ru','@rambler.ru','@list.ru','@inbox.ru')) else None
    if npa and not re.search(r'[а-яa-z1-9]',npa,re.I):npa=None
    if npa in ('нет','-','б/н','б/д','Без номера','0','и другие документы'):npa=None
    territory=field(ls,'Территориальный').split(' / ')[0]
    orgs=sublist(ls,'Для кого')
    scale=sublist(ls,'Размер предприятия')
    branches=sublist(ls,'Поддерживаемые отрасли')
    eligibility=[]
    if orgs:eligibility.append('Категории заявителей — '+', '.join(orgs)+'.')
    if scale:eligibility.append('Размер бизнеса — '+', '.join(x.replace(' бизнес','').lower() for x in scale)+'.')
    if len(branches) in range(1,6):eligibility.append('Отрасли — '+', '.join(x.lower() for x in branches)+'.')
    if req:
        line=next((brief(l,19) for l in req if brief(l,19) and not re.search('^Подтверждается|^[0-9а-я][.)]|^Указан|^Скачать|^См[. ]|^см[. ]',clean(l))),'')
        if line:eligibility.append(line)
        elif not orgs or not scale:
            tests=classify(' '.join(req),[
                (r'реестр\w* (?:субъектов )?(?:МСП|малого и среднего предпринимательства)','включение в реестр МСП'),
                (r'задолженн\w+ (?:по|перед)|обязанност\w* по уплате налог','налоговые и бюджетные обязательства'),
                (r'процедур\w+ банкротств|процесс\w+ (?:ликвидации|реорганизации)','отсутствие процедур банкротства или ликвидации'),
                (r'офшорн\w+ (?:компани|юридич)|иностранн\w+ юридическ','иностранное участие'),
                (r'зарегистрирова\w* (?:в установленном порядке )?на территории','место регистрации'),
                (r'софинансировани','софинансирование'),
                (r'основн\w+ вид\w* (?:экономической )?деятельност','основной вид деятельности'),
                (r'инвестиционн\w+ проект','параметры инвестиционного проекта'),
                (r'просроченн\w+ задолженн','просроченная задолженность'),
                (r'реестр\w+ дисквалифицированн','дисквалификация руководителя'),
                (r'объем\w* выручки|размер\w* выручки','выручка'),
            ])
            if tests:eligibility.append('В требованиях отдельно указаны критерии по следующим пунктам — '+', '.join(tests[:5])+'.')
    body=brief(purpose[0]) if purpose else ''
    if body.rstrip('.')==header.rstrip('.'):body=''
    amount,terms=finance(purpose+benefit)
    if not terms and item['type']=='Субсидия':
        share=uniq(re.findall(r'(?<![\d.,])((?:(?:до|не более|не выше|не превышает|в размере) )?\d{1,3}(?:[,.]\d+)?\s*(?:%|процент(?:ов|а)?)) (?:от )?(?:суммы |размера )?(?:(?:фактически |понес[её]нных |произведенных |понесенных |возникающих |документально |подтвержденных |осуществленных |выплаченных |фактических |и )){0,6}(?:затрат|расходов)',alltext.lower()))
        if len(share)==1 and 'не менее '+share[0] not in alltext.lower() and not re.search(r'софинансировани\w* (?:со стороны |за сч[её]т )?(?:заявител|получател)',alltext,re.I):
            portion=re.sub(r'процент(?:ов|а)?','%',share[0]).replace(' %','%').replace('в размере ','').replace('не превышает','не более')
            terms='Доля расходов по условиям программы — '+portion+'. Состав затрат и ограничения зависят от направления.'
    if not terms:
        sentence=next((brief(l,17) for l in benefit if brief(l,17) and re.search(r'руб|₽|%|год[а ]|лет|месяц',l,re.I)),'')
        if sentence and not body:terms=sentence
    if not body and not terms and len(purpose):body=next((brief(l,18) for l in purpose if brief(l,18) and re.search(r'^[А-ЯЁ]',clean(l))),'')
    use='Направления программы — '+', '.join(topicsFound[:8])+'.' if topicsFound else ''
    docnames=classify(' '.join(docs),doc_types)
    if 'заявление' in docnames and 'заявка' in docnames:docnames.remove('заявка')
    documents=('В перечне есть '+', '.join(docnames)+'.') if docnames else ''
    if not documents and docs:
        documents=next((brief(l,18) for l in docs if brief(l,18) and not re.match('^[0-9а-я][.)]',clean(l)) and not re.search(r'Скачать шаблон|^См[. ]|^Приказ',clean(l))), '')
    if not documents and any('Скачать шаблон' in l or 'Перечень документов Скачать' in l for l in docs):documents='Формы для заполнения опубликованы в разделе «Необходимые документы» ГИСП.'
    forms=uniq([x for i,x in enumerate(basic) if i and basic[i-1]=='### Форма подачи заявки' and x in ['В электронном виде','На бумажном носителе']])
    procedure=' → '.join(steps[:6]) if len(steps)>=2 and len(' '.join(steps[:6]).split())<=24 else ''
    if forms:procedure='Форма подачи — '+', '.join(f.lower() for f in forms)+'. '+procedure
    if not terms and not body:
        for l in benefit+purpose:
            value=brief(l,22)
            if not value or not re.search(r'(?:\d)\s*(?:тыс|млн|млрд|руб|₽|%|процент)',value,re.I):continue
            if not re.search(r'(?:субсиди|возмещ|ставк|выплат|затрат|расход|выручк|компенсац|за[ейё]м|налог)',value,re.I):continue
            if re.search(r'(?:бюджет|[0-9] г\.|квот|средств (?:на|в)|лимит бюджетных)',value,re.I):continue
            terms=value
            break
    if not body and not terms and purpose:
        desc=clean(' '.join(purpose))
        # A marked short excerpt is preferable to an inferred rule.
        if len(desc.split())>20 and not re.search(r'^#|http|@|【|<|^\d+[.)]|^В соответствии с',desc):
            words=desc.split()[:20]
            while words and words[-1].lower() in ['на','в','с','по','при','а','и','к','за','о','об','включая','из','для','от','или','что','в том']:words.pop()
            body=' '.join(words).rstrip(' .;,:')+'…'
    if body and body.startswith(('См.','Скачать','[Input]', 'В соответствии с пунктом')):body=''
    if not terms and benefit and not body:
        body=next((brief(l,19) for l in benefit if brief(l,19)),'')
    if not body and not terms and not eligibility and not use:
        body=next((brief(l,19) for l in info if brief(l,19)),'')
    links=[]
    for t,label in TABS.items():
        if t in parts or any('†'+label+'】' in l for l in basic):
            links.append(dict(label='Условия программы (PDF)' if t=='pdf' else label,url=parts[t]['url'] if t in parts else card+'/'+t))
    dates=[]
    for i,l in enumerate(get('events')):
        match=re.fullmatch(r'(\d\d\.\d\d\.\d{4}) [-–—] (\d\d\.\d\d\.\d{4})',l)
        if not match or not i:continue
        try:a,b=[dt.datetime.strptime(s,'%d.%m.%Y').date().isoformat() for s in match.groups()]
        except ValueError:continue
        name=get('events')[i-1]
        if a<=b and name.startswith('### '):dates.append((b,a,name[4:]))
    checked=max(v['seen'] for v in parts.values())
    result={}
    if dates:
        end,start,name=max(dates)
        if end<checked[:10]: result['pastEvent']=dict(start=start,end=end)
        elif re.fullmatch(r'при[её]м заявок',name,re.I):
            result.update(start=start,deadline=end,status='open' if start<=checked[:10] else 'upcoming')
        elif card.endswith('/10902608'):result['period']='7 декабря 2026 — 15 января 2027. Принимают предложения для перечня технологий. Это отдельный этап до отбора на субсидию.'
        else:result['period']='Событие в ГИСП с '+'.'.join(start.split('-')[::-1])+' по '+'.'.join(end.split('-')[::-1])+'. Даты подачи заявок требуют сверки с объявлением.'
    if '* Не активная' in basic[:10]:result['inactive']=True
    if amount:result['max']=amount
    if item['type'] in ('Субсидия','Поддержка') and amount and re.search(r'(?:размер|сумма) (?:микро)?за[ейё]ма',alltext,re.I) and not re.search(r'консультаци|гаранти|компенсац|возмещени|поручительств',header,re.I):
        result['type']='Займ'
    if op and ('【' in op or op.startswith('#')):op=None
    details=dict(overview=body,operator=op,eligibility=' '.join(eligibility),terms=terms,uses=use,
        procedure=procedure.strip(),documents=documents,frequency=frequency,regulation=npa,form=support,level=territory,contact=contact,links=links)
    return dict(targetId=item['id'],detailsFor=card,url=url,checked=checked,kind='gisp',
                proof=[{k:v[k] for k in ('url','sha256','seen')} for v in parts.values()],
                details={k:v for k,v in details.items() if v},**result)

if __name__=='__main__':
    catalog={i['url']:i for i in json.loads(pathlib.Path(sys.argv[2]).read_text())['items'] if i['status']!='archived' and i['source']=='gisp-index'}
    for url,parts in sorted(read(pathlib.Path(sys.argv[1]),catalog).items()):
        print(json.dumps(extracts(catalog[url],parts),ensure_ascii=False,separators=(',',':')))
