import {
  CARD_COUNT,
  SUITS,
  cardCode,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";

const RANK_COUNT = 13;
const DEFAULT_BEAM_WIDTH = 384;
const DEFAULT_FOUNDATION_BEAM_WIDTH = 24;
const DEFAULT_CANDIDATE_LIMIT = 14;
const DEFAULT_AMBIGUITY_THRESHOLD = 0.36;
const DEFAULT_AMBIGUITY_MARGIN = 0.025;
const EPSILON = 1e-9;

export interface CardDecoderEvidence {
  observedRank: number | null;
  observedSuit: number | null;
  rankScores?: readonly number[];
  suitScores?: readonly number[];
  confidence: number;
}

export interface CardDecoderNode extends CardDecoderEvidence {
  id: string;
  kind: "tableau" | "freecell";
  column?: number;
  row?: number;
  slot?: number;
}

export interface FoundationDecoderObservation extends CardDecoderEvidence {
  id: string;
  slot: number;
  suit: number;
}

export interface CardDecoderCandidate {
  card: Card;
  score: number;
  rankProbability: number;
  suitProbability: number;
  observedMatch: boolean;
}

export interface RankDecoderCandidate {
  rank: number;
  probability: number;
  score: number;
}

export type DecoderDecisionStatus = "accepted" | "ambiguous" | "rejected";

export interface DecoderAlternative {
  card: Card;
  score: number;
  status: DecoderDecisionStatus;
  reason: string;
}

export interface CardDecoderDecision {
  id: string;
  kind: "tableau" | "freecell" | "foundation";
  column?: number;
  row?: number;
  slot?: number;
  suit?: number;
  proposedCard: Card | null;
  selectedCard: Card | null;
  confidence: number;
  margin: number;
  status: DecoderDecisionStatus;
  reason: string;
  alternatives: DecoderAlternative[];
}

export interface FoundationDecoderDecision {
  id: string;
  slot: number;
  suit: number;
  selectedTopRank: number;
  cards: Card[];
  confidence: number;
  margin: number;
  status: DecoderDecisionStatus;
  reason: string;
  alternatives: RankDecoderCandidate[];
}

export interface CardDecoderResult {
  placements: CardDecoderDecision[];
  foundations: FoundationDecoderDecision[];
  foundationCounts: number[];
  unknownCards: Card[];
  complete: boolean;
  score: number;
  warnings: string[];
}

export interface CardDecoderInput {
  deck: readonly Card[];
  nodes: readonly CardDecoderNode[];
  foundationNodes: readonly FoundationDecoderObservation[];
  beamWidth?: number;
  foundationBeamWidth?: number;
  candidateLimit?: number;
  ambiguityThreshold?: number;
  ambiguityMargin?: number;
}

interface FoundationHypothesis {
  counts: number[];
  score: number;
  decisions: Array<{
    observation: FoundationDecoderObservation;
    rank: number;
    probability: number;
    candidates: RankDecoderCandidate[];
  }>;
  usedMask: bigint;
}

interface BeamState {
  assignments: Array<Card | null>;
  usedMask: bigint;
  score: number;
  assignedCount: number;
  foundation: FoundationHypothesis;
}

function normalizeDistribution(
  values: readonly number[] | undefined,
  length: number,
  observed: number | null,
): number[] {
  const distribution = Array.from({ length }, (_, index) => {
    const value = values?.[index];
    return Number.isFinite(value) ? Math.max(0, value ?? 0) : 0;
  });
  let total = distribution.reduce((sum, value) => sum + value, 0);
  if (total < EPSILON && observed !== null && observed >= 0 && observed < length) {
    distribution[observed] = 1;
    total = 1;
  }
  if (total < EPSILON) {
    return distribution.map(() => 1 / length);
  }
  return distribution.map((value) => value / total);
}

function topIndices(
  distribution: readonly number[],
  limit: number,
  include: readonly (number | null)[] = [],
): number[] {
  const indexes = new Set<number>();
  distribution
    .map((score, index) => ({ score, index }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, Math.max(1, limit))
    .forEach(({ index }) => indexes.add(index));
  for (const index of include) {
    if (index !== null && index >= 0 && index < distribution.length) {
      indexes.add(index);
    }
  }
  return [...indexes];
}

function cardBit(card: Card): bigint {
  return 1n << BigInt(card);
}

function cardUsed(mask: bigint, card: Card): boolean {
  return (mask & cardBit(card)) !== 0n;
}

function candidatePriority(
  rankProbability: number,
  suitProbability: number,
  observedRank: number | null,
  observedSuit: number | null,
  rank: number,
  suit: number,
): number {
  return (
    rankProbability * 0.72 +
    suitProbability * 0.28 +
    (observedRank === rank ? 0.08 : 0) +
    (observedSuit === suit ? 0.05 : 0)
  );
}

function cardCandidatesForNode(
  node: CardDecoderNode,
  candidateLimit: number,
): CardDecoderCandidate[] {
  const rankProbabilities = normalizeDistribution(
    node.rankScores,
    RANK_COUNT,
    node.observedRank,
  );
  const suitProbabilities = normalizeDistribution(
    node.suitScores,
    SUITS.length,
    node.observedSuit,
  );
  const ranks = topIndices(rankProbabilities, 3, [node.observedRank]);
  const suits = topIndices(suitProbabilities, 2, [node.observedSuit]);
  const candidates: CardDecoderCandidate[] = [];
  for (const rank of ranks) {
    for (const suit of suits) {
      const card = (suit * RANK_COUNT + rank) as Card;
      const rankProbability = rankProbabilities[rank];
      const suitProbability = suitProbabilities[suit];
      candidates.push({
        card,
        score: candidatePriority(
          rankProbability,
          suitProbability,
          node.observedRank,
          node.observedSuit,
          rank,
          suit,
        ),
        rankProbability,
        suitProbability,
        observedMatch:
          node.observedRank === rank && node.observedSuit === suit,
      });
    }
  }
  if (
    node.observedRank !== null &&
    node.observedSuit !== null &&
    node.observedRank >= 0 &&
    node.observedRank < RANK_COUNT &&
    node.observedSuit >= 0 &&
    node.observedSuit < SUITS.length
  ) {
    const observedCard = (node.observedSuit * RANK_COUNT +
      node.observedRank) as Card;
    if (!candidates.some((candidate) => candidate.card === observedCard)) {
      candidates.push({
        card: observedCard,
        score: candidatePriority(
          rankProbabilities[node.observedRank],
          suitProbabilities[node.observedSuit],
          node.observedRank,
          node.observedSuit,
          node.observedRank,
          node.observedSuit,
        ),
        rankProbability: rankProbabilities[node.observedRank],
        suitProbability: suitProbabilities[node.observedSuit],
        observedMatch: true,
      });
    }
  }
  return candidates
    .filter(
      (candidate, index, all) =>
        all.findIndex((other) => other.card === candidate.card) === index,
    )
    .sort((left, right) => right.score - left.score || left.card - right.card)
    .slice(0, Math.max(1, candidateLimit));
}

function scoreCardForNode(node: CardDecoderNode, card: Card): number {
  const rankProbabilities = normalizeDistribution(
    node.rankScores,
    RANK_COUNT,
    node.observedRank,
  );
  const suitProbabilities = normalizeDistribution(
    node.suitScores,
    SUITS.length,
    node.observedSuit,
  );
  const rank = rankOf(card);
  const suit = suitOf(card);
  return candidatePriority(
    rankProbabilities[rank],
    suitProbabilities[suit],
    node.observedRank,
    node.observedSuit,
    rank,
    suit,
  );
}

function foundationRankCandidates(
  observation: FoundationDecoderObservation,
): RankDecoderCandidate[] {
  const probabilities = normalizeDistribution(
    observation.rankScores,
    RANK_COUNT,
    observation.observedRank,
  );
  return topIndices(probabilities, 3, [observation.observedRank])
    .map((rank) => ({
      rank,
      probability: probabilities[rank],
      score:
        probabilities[rank] * 0.8 +
        (observation.observedRank === rank ? 0.2 : 0),
    }))
    .sort((left, right) => right.score - left.score || left.rank - right.rank);
}

function foundationHypotheses(
  observations: readonly FoundationDecoderObservation[],
  deckSet: ReadonlySet<Card>,
): FoundationHypothesis[] {
  let states: FoundationHypothesis[] = [
    {
      counts: [0, 0, 0, 0],
      score: 0,
      decisions: [],
      usedMask: 0n,
    },
  ];
  for (const observation of observations) {
    if (
      !Number.isInteger(observation.suit) ||
      observation.suit < 0 ||
      observation.suit >= SUITS.length
    ) {
      continue;
    }
    const candidates = foundationRankCandidates(observation);
    const next: FoundationHypothesis[] = [];
    for (const state of states) {
      if (
        state.decisions.some(
          (decision) => decision.observation.suit === observation.suit,
        )
      ) {
        continue;
      }
      for (const candidate of candidates) {
        let usedMask = state.usedMask;
        let valid = true;
        for (let rank = 0; rank <= candidate.rank; rank += 1) {
          const card = (observation.suit * RANK_COUNT + rank) as Card;
          if (!deckSet.has(card) || cardUsed(usedMask, card)) {
            valid = false;
            break;
          }
          usedMask |= cardBit(card);
        }
        if (!valid) {
          continue;
        }
        const counts = [...state.counts];
        counts[observation.suit] = candidate.rank + 1;
        next.push({
          counts,
          score: state.score + Math.log(Math.max(EPSILON, candidate.score)),
          decisions: [
            ...state.decisions,
            {
              observation,
              rank: candidate.rank,
              probability: candidate.probability,
              candidates,
            },
          ],
          usedMask,
        });
      }
    }
    states = next;
  }
  const byCounts = new Map<string, FoundationHypothesis>();
  for (const state of states) {
    const key = state.counts.join(",");
    const current = byCounts.get(key);
    if (!current || state.score > current.score) {
      byCounts.set(key, state);
    }
  }
  return [...byCounts.values()].sort(
    (left, right) => right.score - left.score,
  );
}

function stateScore(score: number): number {
  return Math.log(Math.max(EPSILON, score));
}

export function maximumWeightAssignment(
  weights: readonly (readonly number[])[],
): number[] | null {
  const size = weights.length;
  if (
    size === 0 ||
    weights.some((row) => row.length !== size)
  ) {
    return null;
  }
  const u = new Float64Array(size + 1);
  const v = new Float64Array(size + 1);
  const p = new Int32Array(size + 1);
  const way = new Int32Array(size + 1);
  for (let row = 1; row <= size; row += 1) {
    p[0] = row;
    let column0 = 0;
    const minimum = new Float64Array(size + 1).fill(
      Number.POSITIVE_INFINITY,
    );
    const used = new Uint8Array(size + 1);
    do {
      used[column0] = 1;
      const row0 = p[column0];
      let delta = Number.POSITIVE_INFINITY;
      let column1 = 0;
      for (let column = 1; column <= size; column += 1) {
        if (used[column]) {
          continue;
        }
        const current =
          -weights[row0 - 1][column - 1] - u[row0] - v[column];
        if (current < minimum[column]) {
          minimum[column] = current;
          way[column] = column0;
        }
        if (
          minimum[column] < delta ||
          (minimum[column] === delta && column < column1)
        ) {
          delta = minimum[column];
          column1 = column;
        }
      }
      for (let column = 0; column <= size; column += 1) {
        if (used[column]) {
          u[p[column]] += delta;
          v[column] -= delta;
        } else {
          minimum[column] -= delta;
        }
      }
      column0 = column1;
    } while (p[column0] !== 0);
    do {
      const column1 = way[column0];
      p[column0] = p[column1];
      column0 = column1;
    } while (column0 !== 0);
  }

  const assignment = Array<number>(size).fill(-1);
  for (let column = 1; column <= size; column += 1) {
    if (p[column] > 0) {
      assignment[p[column] - 1] = column - 1;
    }
  }
  return assignment.every((column) => column >= 0) ? assignment : null;
}

export function optimalCardAssignment(
  nodes: readonly CardDecoderNode[],
  availableCards: readonly Card[],
): Card[] | null {
  if (nodes.length === 0 || nodes.length !== availableCards.length) {
    return null;
  }
  const weights = nodes.map((node) =>
    availableCards.map((card) =>
      stateScore(scoreCardForNode(node, card)),
    ),
  );
  const assignment = maximumWeightAssignment(weights);
  return assignment
    ? assignment.map((column) => availableCards[column])
    : null;
}

function optimalCompleteStates(
  nodes: readonly CardDecoderNode[],
  deck: readonly Card[],
  foundations: readonly FoundationHypothesis[],
): BeamState[] {
  const states: BeamState[] = [];
  for (const foundation of foundations) {
    const foundationCards = new Set<Card>();
    for (let suit = 0; suit < SUITS.length; suit += 1) {
      for (let rank = 0; rank < foundation.counts[suit]; rank += 1) {
        foundationCards.add((suit * RANK_COUNT + rank) as Card);
      }
    }
    const availableCards = deck.filter(
      (card) => !foundationCards.has(card),
    );
    if (nodes.length !== availableCards.length) {
      continue;
    }
    const assignments = optimalCardAssignment(nodes, availableCards);
    if (!assignments) {
      continue;
    }
    let usedMask = foundation.usedMask;
    let score = foundation.score;
    assignments.forEach((card, nodeIndex) => {
      if (card === null) {
        return;
      }
      usedMask |= cardBit(card);
      score += stateScore(scoreCardForNode(nodes[nodeIndex], card));
    });
    states.push({
      assignments,
      usedMask,
      score,
      assignedCount: assignments.length,
      foundation,
    });
  }
  return states;
}

function finalizeDecision(
  node: CardDecoderNode,
  selectedCard: Card,
  candidates: readonly CardDecoderCandidate[],
  selectedByOther: ReadonlyMap<Card, string>,
  foundationCards: ReadonlySet<Card>,
  ambiguityThreshold: number,
  ambiguityMargin: number,
  forceAccepted: boolean,
): CardDecoderDecision {
  const uniqueCandidates = candidates.filter(
    (candidate, index, all) =>
      all.findIndex((other) => other.card === candidate.card) === index,
  );
  const selectedIndex = uniqueCandidates.findIndex(
    (candidate) => candidate.card === selectedCard,
  );
  const selectedCandidate =
    selectedIndex >= 0
      ? uniqueCandidates[selectedIndex]
      : {
          card: selectedCard,
          score: scoreCardForNode(node, selectedCard),
          rankProbability: 0,
          suitProbability: 0,
          observedMatch:
            node.observedRank === rankOf(selectedCard) &&
            node.observedSuit === suitOf(selectedCard),
        };
  const alternativesForMargin = uniqueCandidates.filter(
    (candidate) => candidate.card !== selectedCard,
  );
  const secondScore = alternativesForMargin[0]?.score ?? 0;
  const margin = Math.max(0, selectedCandidate.score - secondScore);
  const denominator =
    uniqueCandidates.slice(0, 6).reduce(
      (sum, candidate) => sum + candidate.score,
      0,
    ) || 1;
  const posterior = Math.min(1, selectedCandidate.score / denominator);
  const confidence = Math.min(
    1,
    selectedCandidate.score * 0.5 +
      posterior * 0.15 +
      Math.max(0, Math.min(1, node.confidence)) * 0.35,
  );
  const observedMismatch =
    !selectedCandidate.observedMatch &&
    node.observedRank !== null &&
    node.observedSuit !== null;
  const stronglyObserved =
    selectedCandidate.observedMatch && node.confidence >= 0.7;
  const ambiguous =
    confidence < ambiguityThreshold ||
    (margin < ambiguityMargin && !stronglyObserved);
  const acceptedByGlobalAssignment =
    forceAccepted &&
    confidence >= 0.35 &&
    node.observedRank !== null &&
    node.observedSuit !== null;
  const status: DecoderDecisionStatus =
    ambiguous && !acceptedByGlobalAssignment ? "ambiguous" : "accepted";
  const reasons: string[] = [];
  if (selectedCandidate.observedMatch) {
    reasons.push("selected candidate agrees with the observed corner");
  } else if (observedMismatch) {
    reasons.push("selected candidate differs from the observed corner");
  }
  if (ambiguous && !acceptedByGlobalAssignment) {
    reasons.push(
      `confidence ${confidence.toFixed(3)} or margin ${margin.toFixed(3)} is below the review threshold`,
    );
  } else if (acceptedByGlobalAssignment) {
    reasons.push(
      `accepted by the global one-of-each-card assignment (confidence ${confidence.toFixed(3)}, margin ${margin.toFixed(3)})`,
    );
  } else {
    reasons.push(
      `accepted with confidence ${confidence.toFixed(3)} and margin ${margin.toFixed(3)}`,
    );
  }
  const alternatives = uniqueCandidates
    .slice(0, 6)
    .map((candidate): DecoderAlternative => {
      if (candidate.card === selectedCard) {
        return {
          card: candidate.card,
          score: candidate.score,
          status,
          reason: status === "accepted"
            ? "selected by the global constrained decoder"
            : "best global candidate, but left unknown for review",
        };
      }
      const owner = selectedByOther.get(candidate.card);
      if (owner) {
        return {
          card: candidate.card,
          score: candidate.score,
          status: "rejected",
          reason: `already selected for ${owner}`,
        };
      }
      if (foundationCards.has(candidate.card)) {
        return {
          card: candidate.card,
          score: candidate.score,
          status: "rejected",
          reason: "already implied by the selected foundation prefix",
        };
      }
      return {
        card: candidate.card,
        score: candidate.score,
        status: "rejected",
        reason: "lower-ranked candidate or required by another unique-card assignment",
      };
    });
  return {
    id: node.id,
    kind: node.kind,
    column: node.column,
    row: node.row,
    slot: node.slot,
    proposedCard: selectedCard,
    selectedCard: status === "accepted" ? selectedCard : null,
    confidence,
    margin,
    status,
    reason: reasons.join("; "),
    alternatives,
  };
}

export function decodeCardsGlobally(input: CardDecoderInput): CardDecoderResult {
  const deck = [...new Set(input.deck)].filter(
    (card): card is Card =>
      Number.isInteger(card) && card >= 0 && card < CARD_COUNT,
  );
  const deckSet = new Set(deck);
  const warnings: string[] = [];
  if (deck.length !== CARD_COUNT) {
    warnings.push(
      `The expected deck contains ${deck.length} unique cards instead of ${CARD_COUNT}.`,
    );
  }
  const candidateLimit = Math.max(2, input.candidateLimit ?? DEFAULT_CANDIDATE_LIMIT);
  const beamWidth = Math.max(1, input.beamWidth ?? DEFAULT_BEAM_WIDTH);
  const foundationBeamWidth = Math.max(
    1,
    input.foundationBeamWidth ?? DEFAULT_FOUNDATION_BEAM_WIDTH,
  );
  const ambiguityThreshold =
    input.ambiguityThreshold ?? DEFAULT_AMBIGUITY_THRESHOLD;
  const ambiguityMargin = input.ambiguityMargin ?? DEFAULT_AMBIGUITY_MARGIN;
  const observedFoundations = input.foundationNodes.filter(
    (node) =>
      Number.isInteger(node.suit) &&
      node.suit >= 0 &&
      node.suit < SUITS.length,
  );
  const foundations = foundationHypotheses(observedFoundations, deckSet)
    .slice(0, foundationBeamWidth);
  if (foundations.length === 0) {
    foundations.push({
      counts: [0, 0, 0, 0],
      score: 0,
      decisions: [],
      usedMask: 0n,
    });
  }

  const nodeCandidates = new Map(
    input.nodes.map((node, index) => [
      index,
      cardCandidatesForNode(node, candidateLimit),
    ]),
  );
  const observedCards = new Set<Card>();
  const observedCounts = new Map<Card, number>();
  for (const node of input.nodes) {
    if (node.observedRank !== null && node.observedSuit !== null) {
      const card = (node.observedSuit * RANK_COUNT +
        node.observedRank) as Card;
      observedCards.add(card);
      observedCounts.set(card, (observedCounts.get(card) ?? 0) + 1);
    }
  }
  const globallyMissingCards = deck.filter(
    (card) => !observedCards.has(card),
  );
  const nodeOrder = input.nodes
    .map((node, index) => ({
      index,
      topScore: nodeCandidates.get(index)?.[0]?.score ?? 0,
      confidence: node.confidence,
    }))
    .sort(
      (left, right) =>
        left.confidence - right.confidence ||
        left.topScore - right.topScore ||
        left.index - right.index,
    )
    .map(({ index }) => index);

  let beam: BeamState[] = foundations.map((foundation) => ({
    assignments: Array<Card | null>(input.nodes.length).fill(null),
    usedMask: foundation.usedMask,
    score: foundation.score,
    assignedCount: 0,
    foundation,
  }));

  for (const nodeIndex of nodeOrder) {
    const node = input.nodes[nodeIndex];
    const staticCandidates = nodeCandidates.get(nodeIndex) ?? [];
    const next: BeamState[] = [];
    for (const state of beam) {
      const remainingCards = deck.filter(
        (card) => !cardUsed(state.usedMask, card),
      );
      if (remainingCards.length === 0) {
        continue;
      }
      const scoredFallbacks = remainingCards
        .map((card) => ({
          card,
          score: scoreCardForNode(node, card),
        }))
        .sort(
          (left, right) => right.score - left.score || left.card - right.card,
        );
      const options = new Map<Card, number>();
      const observedCard =
        node.observedRank !== null && node.observedSuit !== null
          ? ((node.observedSuit * RANK_COUNT +
              node.observedRank) as Card)
          : null;
      const uniqueObservedCard =
        observedCard !== null &&
        deckSet.has(observedCard) &&
        observedCounts.get(observedCard) === 1 &&
        !cardUsed(state.usedMask, observedCard);
      const fixedFreeCellObservation =
        node.kind === "freecell" &&
        observedCard !== null &&
        deckSet.has(observedCard) &&
        !cardUsed(state.usedMask, observedCard);
      if (uniqueObservedCard || fixedFreeCellObservation) {
        options.set(observedCard, scoreCardForNode(node, observedCard));
      } else {
        for (const candidate of staticCandidates) {
          if (
            deckSet.has(candidate.card) &&
            !cardUsed(state.usedMask, candidate.card)
          ) {
            options.set(candidate.card, candidate.score);
          }
        }
        for (const fallback of scoredFallbacks.slice(0, Math.max(3, candidateLimit))) {
          if (!options.has(fallback.card)) {
            options.set(fallback.card, fallback.score);
          }
        }
        if (
          observedCard !== null &&
          deckSet.has(observedCard) &&
          !cardUsed(state.usedMask, observedCard) &&
          !options.has(observedCard)
        ) {
          options.set(observedCard, scoreCardForNode(node, observedCard));
        }
      }
      // When OCR produces duplicate cards, the true card at one of those
      // positions is absent from the complete observation set. Keep those
      // repair candidates available even when their local probability is not
      // in the node's top-k list.
      if (!uniqueObservedCard && !fixedFreeCellObservation) {
        for (const repairCard of globallyMissingCards) {
          if (
            !cardUsed(state.usedMask, repairCard) &&
            !options.has(repairCard)
          ) {
            options.set(repairCard, scoreCardForNode(node, repairCard));
          }
        }
      }
      for (const [card, score] of options) {
        const assignments = [...state.assignments];
        assignments[nodeIndex] = card;
        next.push({
          assignments,
          usedMask: state.usedMask | cardBit(card),
          score: state.score + stateScore(score),
          assignedCount: state.assignedCount + 1,
          foundation: state.foundation,
        });
      }
    }
    beam = next
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.assignedCount - left.assignedCount,
      )
      .slice(0, beamWidth);
    if (beam.length === 0) {
      warnings.push("The constrained decoder exhausted all feasible card assignments.");
      break;
    }
  }

  const optimalStates = optimalCompleteStates(input.nodes, deck, foundations);
  if (optimalStates.length === 0) {
    warnings.push("The global one-of-each-card assignment solver found no complete matching.");
  }
  const completeStates = [
    ...optimalStates,
    ...beam.filter(
      (state) =>
        state.assignedCount === input.nodes.length &&
        input.nodes.every((_, index) => state.assignments[index] !== null),
    ),
  ]
    .sort((left, right) => right.score - left.score);
  const selectedState =
    optimalStates[0] ??
    completeStates[0] ??
    [...beam].sort(
      (left, right) =>
        right.assignedCount - left.assignedCount ||
        right.score - left.score,
    )[0];
  const selectedByOptimalAssignment =
    selectedState !== undefined &&
    optimalStates.includes(selectedState);

  const foundationCounts = selectedState?.foundation.counts ?? [0, 0, 0, 0];
  const foundationCards = new Set<Card>();
  for (let suit = 0; suit < SUITS.length; suit += 1) {
    for (let rank = 0; rank < foundationCounts[suit]; rank += 1) {
      foundationCards.add((suit * RANK_COUNT + rank) as Card);
    }
  }
  const expectedNonFoundationCards = deck.filter(
    (card) => !foundationCards.has(card),
  );
  const nodesExact =
    input.nodes.length === expectedNonFoundationCards.length;
  if (!nodesExact) {
    warnings.push(
      `Detected ${input.nodes.length} non-foundation card positions for ${expectedNonFoundationCards.length} remaining cards.`,
    );
  }

  const placements: CardDecoderDecision[] = [];
  const selectedByOther = new Map<Card, string>();
  for (let index = 0; index < input.nodes.length; index += 1) {
    const card = selectedState?.assignments[index];
    if (card !== null && card !== undefined) {
      selectedByOther.set(card, input.nodes[index].id);
    }
  }
  for (let index = 0; index < input.nodes.length; index += 1) {
    const node = input.nodes[index];
    const proposedCard = selectedState?.assignments[index] ?? null;
    const candidates = nodeCandidates.get(index) ?? [];
    if (proposedCard === null) {
      placements.push({
        id: node.id,
        kind: node.kind,
        column: node.column,
        row: node.row,
        slot: node.slot,
        proposedCard: null,
        selectedCard: null,
        confidence: 0,
        margin: 0,
        status: "ambiguous",
        reason: "no card could be selected under the unique-deck constraints",
        alternatives: candidates.slice(0, 6).map((candidate) => ({
          card: candidate.card,
          score: candidate.score,
          status: "rejected",
          reason: "not selected by the constrained decoder",
        })),
      });
      continue;
    }
    const otherOwners = new Map(selectedByOther);
    otherOwners.delete(proposedCard);
    placements.push(
      finalizeDecision(
        node,
        proposedCard,
        candidates,
        otherOwners,
        foundationCards,
        ambiguityThreshold,
        ambiguityMargin,
        selectedByOptimalAssignment,
      ),
    );
  }

  const selectedFoundationDecisions: FoundationDecoderDecision[] =
    selectedState?.foundation.decisions.map((decision) => {
      const candidates = decision.candidates;
      const selectedIndex = candidates.findIndex(
        (candidate) => candidate.rank === decision.rank,
      );
      const selected = candidates[selectedIndex] ?? {
        rank: decision.rank,
        probability: decision.probability,
        score: decision.probability,
      };
      const second = candidates.find(
        (candidate) => candidate.rank !== decision.rank,
      );
      const margin = Math.max(0, selected.score - (second?.score ?? 0));
      const denominator =
        candidates.reduce((sum, candidate) => sum + candidate.score, 0) || 1;
      const posterior = selected.score / denominator;
      const confidence = Math.min(
        1,
        selected.score * 0.65 +
          posterior * 0.15 +
          Math.max(
            0,
            Math.min(1, decision.observation.confidence),
          ) *
            0.2,
      );
      const ambiguous =
        confidence < ambiguityThreshold || margin < ambiguityMargin;
      return {
        id: decision.observation.id,
        slot: decision.observation.slot,
        suit: decision.observation.suit,
        selectedTopRank: decision.rank,
        cards: Array.from(
          { length: decision.rank + 1 },
          (_, rank) => (decision.observation.suit * RANK_COUNT + rank) as Card,
        ),
        confidence,
        margin,
        status: ambiguous ? "ambiguous" : "accepted",
        reason: ambiguous
          ? `foundation top-card confidence ${confidence.toFixed(3)} or margin ${margin.toFixed(3)} is below the review threshold`
          : `foundation prefix accepted with confidence ${confidence.toFixed(3)} and margin ${margin.toFixed(3)}`,
        alternatives: candidates,
      };
    }) ?? [];

  const ambiguousPlacements = placements.filter(
    (decision) => decision.status === "ambiguous",
  );
  const ambiguousFoundations = selectedFoundationDecisions.filter(
    (decision) => decision.status === "ambiguous",
  );
  const unknownCards = new Set<Card>();
  for (const decision of ambiguousPlacements) {
    if (decision.proposedCard !== null) {
      unknownCards.add(decision.proposedCard);
    }
    decision.alternatives
      .slice(0, 3)
      .forEach((candidate) => unknownCards.add(candidate.card));
  }
  for (const decision of ambiguousFoundations) {
    decision.alternatives
      .slice(0, 3)
      .flatMap((candidate) =>
        Array.from(
          { length: candidate.rank + 1 },
          (_, rank) => (decision.suit * RANK_COUNT + rank) as Card,
        ),
      )
      .forEach((card) => unknownCards.add(card));
  }

  const acceptedPlacements = placements.filter(
    (decision) => decision.status === "accepted",
  );
  const complete =
    nodesExact &&
    ambiguousPlacements.length === 0 &&
    ambiguousFoundations.length === 0 &&
    acceptedPlacements.length === input.nodes.length &&
    completeUniqueDeckCount(
      acceptedPlacements,
      foundationCards,
      deck,
    ) === deck.length;
  if (ambiguousPlacements.length > 0 || ambiguousFoundations.length > 0) {
    warnings.push(
      `${ambiguousPlacements.length + ambiguousFoundations.length} recognition decision${ambiguousPlacements.length + ambiguousFoundations.length === 1 ? " is" : "s are"} ambiguous and left for review.`,
    );
  }
  if (!complete && nodesExact && ambiguousPlacements.length === 0) {
    warnings.push("The decoder did not produce a complete one-of-each-card assignment.");
  }

  return {
    placements,
    foundations: selectedFoundationDecisions,
    foundationCounts,
    unknownCards: [...unknownCards].sort((left, right) => left - right),
    complete,
    score: selectedState?.score ?? Number.NEGATIVE_INFINITY,
    warnings,
  };
}

function completeUniqueDeckCount(
  placements: readonly CardDecoderDecision[],
  foundationCards: ReadonlySet<Card>,
  deck: readonly Card[],
): number {
  const seen = new Set<Card>(foundationCards);
  for (const decision of placements) {
    if (decision.selectedCard === null || seen.has(decision.selectedCard)) {
      return -1;
    }
    seen.add(decision.selectedCard);
  }
  return deck.every((card) => seen.has(card)) ? seen.size : -1;
}

export function cardDecoderCandidateLabel(candidate: {
  card: Card;
}): string {
  return cardCode(candidate.card);
}
