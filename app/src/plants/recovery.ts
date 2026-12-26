import { LOW_CONFIDENCE } from '@/diagnosis/confidence';
import { normalize } from '@/diagnosis/kindwiseMap';
import type { Answer, Candidate, ConditionId } from '@/diagnosis/types';

export type CareContext = {
  topic: Exclude<ConditionId, 'healthy'> | 'nutrient' | 'other';
  setting: 'ground' | 'indoor' | 'outdoor' | 'unknown';
  unsure: boolean;
};

export function careContext(
  top: Candidate,
  location: Answer | undefined,
  unsure: boolean,
  demo: boolean,
  rejected: boolean,
): CareContext | null {
  if (demo || rejected || top.rejected || top.conditionId === 'healthy') return null;
  const nutrient = normalize(top.disease?.name ?? '') === 'nutrient deficiency';
  return {
    topic: top.conditionId ?? (nutrient ? 'nutrient' : 'other'),
    setting:
      location === 'location_ground'
        ? 'ground'
        : location === 'location_indoor_pot'
          ? 'indoor'
          : location === 'location_outdoor_pot'
            ? 'outdoor'
            : 'unknown',
    unsure: unsure || !(top.confidence >= LOW_CONFIDENCE && top.confidence <= 1),
  };
}

// Fixed, public references. Observation windows are check-ins, never instructions to reapply.
const sources = {
  compost: ['RHS · Home composting', 'https://www.rhs.org.uk/soil-composts-mulches/composting'],
  indoorFeed: [
    'Maryland Extension · Indoor fertiliser',
    'https://extension.umd.edu/resource/fertilizer-indoor-plants',
  ],
  feed: [
    'Minnesota Extension · Soil reports',
    'https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/quick-guide-to-fertilizing-plants',
  ],
  soil: [
    'RHS · Nutrient deficiencies',
    'https://www.rhs.org.uk/prevention-protection/nutrient-deficiencies',
  ],
  garden: ['RHS · Watering', 'https://www.rhs.org.uk/garden-jobs/watering'],
  container: [
    'Maryland Extension · Watering',
    'https://extension.umd.edu/resource/watering-indoor-plants',
  ],
  roots: [
    'Maryland Extension · Problem signs',
    'https://extension.umd.edu/resource/diagnose-indoor-plant-problems',
  ],
  light: [
    'Minnesota Extension · Light',
    'https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/lighting-for-indoor-plants',
  ],
  mites: [
    'Minnesota Extension · Spider mites',
    'https://extension.umn.edu/garden-and-home/yard-and-garden/yard-and-garden-insects/spider-mites',
  ],
  indoor: [
    'Minnesota Extension · Indoor pests',
    'https://extension.umn.edu/garden-and-home/yard-and-garden/yard-and-garden-insects/insects-on-indoor-plants',
  ],
} as const;

export type CareSource = (typeof sources)[keyof typeof sources];
export type Choice = {
  id: string;
  label: string;
  title: string;
  action: string;
  watch: string;
  days: number | null;
  product?: boolean;
  observation?: boolean;
};
type Entry = Choice & { at: string };
type Journal = { history: Entry[]; originalContext: CareContext };
type Visit = {
  question: string;
  hint: string;
  choices: Choice[];
  sources: CareSource[];
  dueAt: string | null;
  last?: Entry;
  history: Entry[];
};

const day = 86_400_000;
const growth = 'Compare the newest leaves with your scan. Is yellowing spreading to more leaves?';
const observe: Choice = {
  id: 'observe',
  label: 'I’m not sure',
  title: 'Pick a leaf to follow',
  action:
    'Choose one affected leaf and a nearby healthy leaf. Note where the damage stops. Hold off on new treatments while the cause is unclear.',
  watch: 'Check the same leaves in similar light. Look for new damage beyond the original area.',
  days: 2,
  observation: true,
};
const help: Choice = {
  id: 'worse',
  label: 'It’s getting worse',
  title: 'Get a second opinion',
  action:
    'Pause this plan. Show a local plant clinic the whole plant, leaf undersides, your original photo and what you tried. Ask for help today if the plant is collapsing or the stem is soft.',
  watch: '',
  days: null,
  observation: true,
};

function firstVisit({ topic, setting, unsure }: CareContext) {
  const pot = setting === 'indoor' || setting === 'outdoor';
  if (topic === 'spider_mites')
    return {
      question: 'Can you see moving specks?',
      hint: 'Hold white paper below a marked leaf and tap it. Look underneath for fine webbing and tiny moving dots. A speck alone can’t identify a mite.',
      sources: [sources.mites, sources.indoor],
      choices: [
        {
          id: 'rinse',
          label: 'Moving specks and fine webbing',
          title: 'Rinse the leaf undersides',
          action:
            (pot ? 'Separate it from other plants. ' : '') +
            'Support the leaves and rinse both sides with plain water if they tolerate rinsing. Skip dish soap, which can burn leaves.',
          watch:
            'Tap the same leaves over white paper again. Count moving specks and look for fresh webbing.',
          days: 3,
        },
        {
          ...observe,
          label: 'No clear signs or I’m not sure',
          watch: 'Repeat the white paper check. Look for fresh webbing and moving specks.',
        },
      ],
    };
  if (topic === 'low_light' || topic === 'sunburn') {
    const dim = topic === 'low_light';
    return {
      question: dim
        ? 'Is new growth reaching for light?'
        : 'Are the pale patches on the sunny side?',
      hint: 'Compare the shaded leaves with the side facing the light. Check how much light this species needs.',
      sources: [sources.light],
      choices: [
        {
          id: 'light',
          label: dim ? 'Yes, stems are long and thin' : 'Yes, after stronger sun',
          title: dim ? 'Try a brighter spot gradually' : 'Soften the strongest sunlight',
          action: dim
            ? pot
              ? 'If the spot is too dim for this species, move it gradually toward brighter indirect light.'
              : 'Check what is shading the plant. If this species needs more light, reduce removable shade gradually.'
            : pot
              ? 'If the plant was just moved into strong sun, return it to its previous gentler light.'
              : 'Use temporary shade during the harshest direct sun if this species needs protection.',
          watch: dim
            ? 'Check whether the newest stem is less stretched.'
            : 'Look for fresh pale or brown patches on previously clear leaves.',
          days: 7,
        },
        observe,
      ],
    };
  }
  if (topic === 'other')
    return {
      question: 'Where does the damage stop?',
      hint: 'We don’t have a specific treatment for this result. Record a baseline and ask a plant clinic to identify the cause before treating.',
      sources: [],
      choices: [{ ...observe, label: 'Track the affected leaves' }, help],
    };

  const nutrient = topic === 'nutrient';
  const wet: Choice = {
    id: 'wet',
    label: 'Stays wet or puddles form',
    title: 'Give excess water a way out',
    action:
      'Pause extra watering while the soil is saturated. ' +
      (pot
        ? 'Empty standing water from the saucer and check that the drainage holes are clear.'
        : 'Check where water collects and whether rain or irrigation keeps the roots soaked.') +
      ' Hold off on feeding.',
    watch:
      'Is the soil draining? Watch for wilting in wet soil or a soft stem. Get help promptly if either appears.',
    days: 2,
  };
  const dry: Choice = {
    id: 'dry',
    label: 'Dry around the roots',
    title: 'Check the need for water',
    action:
      'If this species is ready for water, ' +
      (pot
        ? 'water slowly until excess drains out, then empty the saucer.'
        : 'water the soil slowly at the base, checking that moisture reaches the roots.') +
      ' Skip feeding for now. Let the soil guide the next watering.',
    watch:
      'Feel the soil below the surface again. Are the leaves holding up better without new wilting?',
    days: 2,
  };
  const choices: Choice[] = [wet];
  if (topic !== 'root_rot') choices.push(dry);
  if (nutrient) {
    choices.push(
      {
        id: 'older',
        label: 'Even moisture, older leaves pale first',
        title: 'Check the older leaves',
        action:
          'Even yellowing and weak growth can fit nitrogen shortage. Yellow areas between green veins can have other causes. Check recent feeding and ask for a soil or growing medium test before adding nutrients.',
        watch: growth,
        days: 7,
        observation: true,
      },
      {
        id: 'young',
        label: 'Even moisture, young leaves yellow between veins',
        title: 'Check nutrient uptake',
        action:
          'Iron uptake is one possibility. Check the pH of the soil or growing medium against the needs of this plant. A leaf photo alone cannot tell you which supplement to use.',
        watch: growth,
        days: 7,
        observation: true,
      },
    );
    if (setting === 'ground' && !unsure)
      choices.push(
        {
          id: 'compost',
          label: 'Even moisture, soil report recommends compost and I haven’t fed yet',
          title: 'Use finished home compost',
          action:
            'If your soil report calls for it, mulch with mature, crumbly compost made from garden waste and vegetable peelings. Keep it clear of stems. Raw scraps aren’t ready to use. This is gradual soil care, not a quick fix.',
          watch: growth + ' Check the trend before changing anything else.',
          days: 7,
        },
        {
          id: 'feed',
          label: 'Even moisture, soil test recommends nitrogen and I haven’t fed yet',
          title: 'Match the feed to your soil report',
          action:
            'Only use a nitrogen fertiliser if the current report recommends it for this crop. Check that the label covers your plant, including edible use. Follow the report and label. If they disagree, ask the testing service first. Don’t combine feeds.',
          watch: growth + ' Do not add another dose based on this check.',
          days: 7,
          product: true,
        },
      );
    if (setting === 'indoor' && !unsure)
      choices.push({
        id: 'feed',
        label: 'Even moisture, actively growing and feeding is due for this species',
        title: 'Check the houseplant feed',
        action:
          'Only if the plant is actively growing, roots are healthy and no recent or slow-release feed is still working, choose a houseplant fertiliser labelled for this plant and use. Follow its label. Skip feeding if any of these checks are uncertain.',
        watch: growth + ' This check is not a feeding schedule.',
        days: 7,
        product: true,
      });
  }
  if (topic === 'root_rot' || topic === 'overwatering') {
    choices.unshift({ ...help, label: 'Wilting in wet soil or a soft stem' });
  }
  choices.push(observe);
  return {
    question: 'How does the soil feel near the roots?',
    hint: nutrient
      ? 'Dry or waterlogged roots can look like a nutrient shortage. Check below the surface before adding feed.'
      : 'Check below the surface before changing watering. If the stem is soft or the plant is collapsing, get local help today.',
    sources: [
      pot ? sources.container : sources.garden,
      nutrient ? sources.soil : sources.roots,
      ...(nutrient && !unsure && setting === 'ground' ? [sources.compost, sources.feed] : []),
      ...(nutrient && !unsure && setting === 'indoor' ? [sources.indoorFeed] : []),
    ],
    choices,
  };
}

const finish: Choice = {
  id: 'finish',
  label: 'No new damage, finish tracking',
  title: 'Tracking complete',
  action:
    'You reported no new damage. Keep your usual checks and return to this record if symptoms come back.',
  watch: '',
  days: null,
  observation: true,
};

function followUp(ctx: CareContext, history: Entry[], at: string, dueAt: string): Choice[] {
  const last = history[history.length - 1];
  if (at < dueAt) return [help];
  const sinceStart = Date.parse(at) - Date.parse(history[0].at);
  const baseline = firstVisit(ctx).choices;
  const previous = [...history].reverse().find((e) => baseline.some((c) => c.id === e.id));
  const productUsed = history.some((e) => e.product || e.id === 'compost');
  const sign =
    previous?.id === 'wet'
      ? 'soil is draining and wilting has eased'
      : previous?.id === 'dry'
        ? 'leaves are firmer and no more are wilting'
        : ctx.topic === 'spider_mites'
          ? 'fewer moving specks and less fresh webbing'
          : ctx.topic === 'nutrient'
            ? 'new leaves look greener and yellowing has stopped spreading'
            : ctx.topic === 'low_light'
              ? 'new growth is less stretched'
              : 'no fresh damage and new growth looks healthy';
  const better: Choice = {
    id: 'better',
    label: 'It’s improving · ' + sign,
    title: 'Watch the next growth',
    action:
      'Keep the current conditions steady. There’s no need to repeat a treatment based on this check. Improvement alone doesn’t confirm the cause.',
    watch: last.watch,
    days: sinceStart < 7 * day ? Math.ceil(7 - sinceStart / day) : 7,
    observation: true,
  };
  const same: Choice = {
    id: 'same',
    label: 'No clear change',
    title: 'Check another possible cause',
    action:
      previous?.id === 'wet'
        ? 'Check drainage again. If the soil stays wet or the plant wilts, ask a plant clinic to check root health before watering or feeding again.'
        : previous?.id === 'dry'
          ? 'Check below the surface again. If it’s damp but leaves still droop, avoid extra water and get the roots checked.'
          : ctx.topic === 'nutrient'
            ? 'Review recent feeding and check soil pH and drainage. Ask a local testing service about this crop before changing feed.'
            : ctx.topic === 'spider_mites'
              ? 'Inspect the undersides with a magnifier. Confirm what the specks are before choosing any product.'
              : 'Review recent changes in light and moisture. Compare with the original photo before trying a different treatment.',
    watch: last.watch,
    days: 3,
    observation: true,
  };
  const choices = [better];
  if (sinceStart >= 7 * day) choices.push(finish);
  if (last.id === 'same' || last.id === 'unclear' || last.id === 'soap' || sinceStart >= 14 * day) {
    choices.push({ ...help, id: 'stalled', label: 'Still unchanged or hard to tell' });
  } else {
    choices.push(same, {
      ...observe,
      id: 'unclear',
      label: 'Too early to tell',
      watch: last.watch,
    });
  }
  // A change in conditions can make a different household step useful. Never loop a product.
  if (!productUsed && sinceStart < 14 * day) {
    for (const option of baseline) {
      if (
        history.some((e) => e.id === option.id) ||
        option.id === 'observe' ||
        option.id === 'worse'
      )
        continue;
      if ((option.product || option.id === 'compost') && previous?.id !== 'older') continue;
      if (
        previous?.id !== 'observe' &&
        !['wet', 'dry', 'older', 'young', 'feed', 'compost'].includes(option.id)
      )
        continue;
      choices.push(option);
    }
  }
  if (
    previous?.id === 'rinse' &&
    !productUsed &&
    !ctx.unsure &&
    ctx.setting === 'indoor' &&
    (last.id === 'rinse' || last.id === 'same') &&
    sinceStart < 14 * day
  ) {
    choices.push({
      id: 'soap',
      label: 'Confirmed mites persist after rinsing on an indoor ornamental',
      title: 'Check the label before using soap',
      action:
        'For a non-edible ornamental only, consider commercial insecticidal soap labelled locally for indoor use on this plant and spider mites. Follow all label precautions and intervals. Never substitute dish soap.',
      watch: 'Look for live mites and new leaf damage. The next check is for observation only.',
      days: 3,
      product: true,
    });
  }
  return [...choices, help];
}

function buildVisit(ctx: CareContext, history: Entry[], at: string): Visit {
  const first = firstVisit(ctx);
  const last = history.at(-1);
  if (!last) return { ...first, history, dueAt: null };
  const dueAt =
    last.days === null ? null : new Date(Date.parse(last.at) + last.days * day).toISOString();
  return {
    last,
    history,
    dueAt,
    sources: first.sources,
    question: !dueAt
      ? last.title
      : at < dueAt
        ? 'What to watch'
        : 'What changed since your last check?',
    hint: last.watch,
    choices: dueAt ? followUp(ctx, history, at, dueAt) : [],
  };
}

function validTime(at: unknown): at is string {
  return (
    typeof at === 'string' &&
    Number.isFinite(Date.parse(at)) &&
    at.length === 24 &&
    new Date(at).toISOString() === at &&
    at < '9999'
  );
}

// Replay only choices that were actually available at the time. Stored text never becomes advice.
function replayJournal(ctx: CareContext, raw: string | null): Journal | null {
  if (raw === null) return { history: [], originalContext: ctx };
  try {
    const data: unknown = JSON.parse(raw);
    if (
      !data ||
      typeof data !== 'object' ||
      !('version' in data) ||
      data.version !== 1 ||
      !('topic' in data) ||
      data.topic !== ctx.topic ||
      !('setting' in data) ||
      data.setting !== ctx.setting ||
      !('unsure' in data) ||
      typeof data.unsure !== 'boolean' ||
      !('events' in data) ||
      !Array.isArray(data.events) ||
      !data.events.length
    )
      return null;
    const originalContext = { ...ctx, unsure: data.unsure };
    const history: Entry[] = [];
    for (const event of data.events) {
      if (!validTime(event?.at) || event.at < (history.at(-1)?.at ?? '')) return null;
      const choice = buildVisit(originalContext, history, event.at).choices.find((c) => c.id === event.id);
      if (!choice) return null;
      history.push({ ...choice, at: event.at });
    }
    return { history, originalContext };
  } catch {
    return null;
  }
}

export function readJournal(ctx: CareContext, raw: string | null): Entry[] | null {
  return replayJournal(ctx, raw)?.history ?? null;
}

function nextJournalVisit(ctx: CareContext, journal: Journal, at: string) {
  // Replay historical choices as recorded and use the more cautious context for new ones.
  return buildVisit(
    { ...ctx, unsure: ctx.unsure || journal.originalContext.unsure },
    journal.history,
    at,
  );
}

export function nextVisit(ctx: CareContext, raw: string | null, at: string) {
  const journal = replayJournal(ctx, raw);
  return journal && validTime(at) ? nextJournalVisit(ctx, journal, at) : null;
}

export function recordVisit(ctx: CareContext, raw: string | null, id: string, at: string): string {
  const journal = replayJournal(ctx, raw);
  if (!journal || !validTime(at)) throw new Error('Invalid recovery step');
  const visit = nextJournalVisit(ctx, journal, at);
  if (at < (visit.last?.at ?? '') || !visit.choices.some((c) => c.id === id)) {
    throw new Error('Invalid recovery step');
  }
  const events = visit.history.map((e) => ({ id: e.id, at: e.at }));
  return JSON.stringify({
    version: 1,
    topic: ctx.topic,
    setting: ctx.setting,
    unsure: journal.originalContext.unsure,
    events: [...events, { id, at }],
  });
}
