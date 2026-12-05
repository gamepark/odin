import { CustomMove, isCustomMoveType, isMoveItemTypeAtOnce, ItemMove, MaterialMove } from '@gamepark/rules-api'
import { groupBy, isEqual, orderBy, uniqWith } from 'es-toolkit/compat'
import { Card, getCardValue } from '../material/Card'
import { LocationType, MiddleOfTable } from '../material/LocationType'
import { MaterialType } from '../material/MaterialType'
import { PlayerId } from '../PlayerId'
import { BasePlayerTurn } from './BasePlayerTurn'
import { CustomMoveType } from './CustomMoveType'
import { SortHelper } from './helper/SortHelper'
import { Memory } from './Memory'
import { RuleId } from './RuleId'

export class PlayCardsRule extends BasePlayerTurn {
  onRuleStart() {
    const table = this.table
    const tableSize = table.length
    const hand = this.playableCards

    if (hand.length < tableSize) {
      return [this.customMove(CustomMoveType.Pass)]
    }
    return []
  }

  getPlayerMoves() {
    return this.getAvailableMoves()
  }

  getAvailableMoves() {
    const playableCards = this.playableCards
    const table = this.table
    const tableSize = table.length

    const moves: MaterialMove[] = []

    const combinations = this.getPlayableCombinations(
      playableCards.getItems().map((item) => item.id as Card),
      tableSize,
      this.tableValue
    )

    // Rulebook, "Fin d'une manche" case 1: playing the whole hand at once regardless of the count
    // is only allowed to the player who starts a new trick, so never on top of cards already played.
    const allHandCombination = tableSize
      ? []
      : this.getPlayableCombinations(
          playableCards.getItems().map((item) => item.id as Card),
          playableCards.length,
          this.tableValue
        )

    const sortHelper = new SortHelper(this.game)
    if (allHandCombination.length) {
      moves.push(
        ...allHandCombination.map((c) =>
          playableCards
            .id((id: Card) => c.includes(id))
            .sort(...sortHelper.sortByValue)
            .moveItemsAtOnce({
              type: LocationType.MiddleOfTable,
              id: MiddleOfTable.Next
            })
        )
      )
    }

    moves.push(
      ...combinations.map((c) =>
        playableCards
          .id((id: Card) => c.includes(id))
          .sort(...sortHelper.sortByValue)
          .moveItemsAtOnce({
            type: LocationType.MiddleOfTable,
            id: MiddleOfTable.Next
          })
      )
    )

    if (table.length) {
      moves.push(this.customMove(CustomMoveType.Pass))
    }

    return moves
  }

  get tableValue() {
    const table = this.table
    return !table.length ? 0 : this.concatCardValue(table.getItems().map((item) => item.id as Card))
  }

  onCustomMove(move: CustomMove) {
    if (!isCustomMoveType(CustomMoveType.Pass)(move)) return []
    const moves: MaterialMove[] = []
    const nextTable = this.nextTable
    if (nextTable.length) {
      moves.push(
        nextTable.moveItemsAtOnce({
          type: LocationType.Hand,
          player: this.player
        })
      )
    }

    moves.push(...this.goToNextPlayer())
    return moves
  }

  afterItemMove(move: ItemMove) {
    if (!isMoveItemTypeAtOnce(MaterialType.Card)(move) || move.location.type !== LocationType.MiddleOfTable) return []
    const moves: MaterialMove[] = []
    this.memorize(Memory.LastPlayerThatPlay, this.player)

    if (this.hand.length > 0) {
      moves.push(this.customMove(CustomMoveType.TurnTempo))
    }

    moves.push(this.startRule(RuleId.PickCard))
    return moves
  }

  goToNextPlayer() {
    const next = this.nextPlayer
    const moves: MaterialMove[] = []

    const lastPlayerThatPlay = this.remind<PlayerId | undefined>(Memory.LastPlayerThatPlay)
    if (lastPlayerThatPlay && next === lastPlayerThatPlay) {
      this.forget(Memory.LastPlayerThatPlay)
      const table = this.table
      if (table.length) {
        moves.push(
          this.table.moveItemsAtOnce({
            type: LocationType.Discard
          })
        )
      }
      moves.push(this.startRule(RuleId.ChangePlayer))
    } else {
      moves.push(this.startPlayerTurn(RuleId.PlayCards, this.nextPlayer))
    }

    return moves
  }

  get firstPlayer() {
    return this.remind<PlayerId>(Memory.FirstPlayer)
  }

  get table() {
    return this.material(MaterialType.Card).location(LocationType.MiddleOfTable).locationId(MiddleOfTable.Current)
  }

  get nextTable() {
    return this.material(MaterialType.Card).location(LocationType.MiddleOfTable).locationId(MiddleOfTable.Next)
  }

  get playableCards() {
    return this.material(MaterialType.Card).location(
      (l) => (l.type === LocationType.Hand && l.player === this.player) || (l.type === LocationType.MiddleOfTable && l.id === MiddleOfTable.Next)
    )
  }

  get hand() {
    return this.material(MaterialType.Card).location(LocationType.Hand).player(this.player)
  }

  kCombinations<T>(arr: T[], k: number): T[][] {
    if (k === 0) return [[]]
    if (arr.length < k) return []
    if (arr.length === k) return [arr]
    const [first, ...rest] = arr
    return [...this.kCombinations(rest, k), ...this.kCombinations(rest, k - 1).map((comb) => [first, ...comb])]
  }

  /**
   * Calcule la valeur concaténée d'un ensemble de cartes (triées décroissant).
   */
  concatCardValue(cards: Card[]): number {
    const values = cards.map((card) => getCardValue(card)).sort((a, b) => getCardValue(b) - getCardValue(a))
    return parseInt(values.join(''), 10)
  }

  /**
   * Renvoie toutes les combinaisons jouables selon les règles.
   * @param hand Les cartes en main
   * @param tableCount Nombre de cartes déjà posées sur la table
   * @param tableValue Valeur concaténée déjà posée sur la table
   */
  getPlayableCombinations(hand: Card[], tableCount: number, tableValue: number): Card[][] {
    const results: Card[][] = []

    // Grouper par couleur
    const byColor = groupBy(hand, (card) => card % 10)
    // Grouper par valeur
    const byValue = groupBy(hand, (card) => Math.floor(card / 10))

    for (const group of [byColor, byValue]) {
      for (const cards of Object.values(group)) {
        for (const count of [tableCount, tableCount + 1]) {
          if (cards.length >= count) {
            for (const comb of this.kCombinations(cards, count)) {
              if (this.concatCardValue(comb) > tableValue) {
                results.push(comb)
              }
            }
          }
        }
      }
    }

    const unique = uniqWith(results, (a, b) => isEqual(orderBy(a), orderBy(b)))
    return unique
  }
}
