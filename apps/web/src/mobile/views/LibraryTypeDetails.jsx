import { api } from '../../api.js'
import { extractMobileMediaSlides } from '../thumbnailLoader.jsx'
import MobileCarouselViewer from '../components/library/MobileCarouselViewer.jsx'
import MovieScreen from '../components/library/MovieScreen.jsx'
import RecipeScreen from '../components/library/RecipeScreen.jsx'
import GameScreen from '../components/library/GameScreen.jsx'
import BookScreen from '../components/library/BookScreen.jsx'
import PlaceScreen from '../components/library/PlaceScreen.jsx'
import PodcastScreen from '../components/library/PodcastScreen.jsx'
import ProductScreen from '../components/library/ProductScreen.jsx'
import VideoDetailScreen from '../components/library/VideoDetailScreen.jsx'
import PostArticleScreen from '../components/library/PostArticleScreen.jsx'
import NoteChecklistScreen from '../components/library/NoteChecklistScreen.jsx'

/* Router for per-kind Library detail content (library revamp boards §8).
   The host (MobileLibraryItem) owns the top bar, tab strip, sheets and bottom
   dock; each kind screen owns its hero band, title, status controls and
   overview content. */

const SCREENS = {
  video: VideoDetailScreen,
  article: PostArticleScreen,
  post: PostArticleScreen,
  note: NoteChecklistScreen,
  movie: MovieScreen,
  recipe: RecipeScreen,
  game: GameScreen,
  book: BookScreen,
  place: PlaceScreen,
  podcast: PodcastScreen,
  product: ProductScreen,
}

export const KIND_SCREEN_NAMES = Object.keys(SCREENS)

export default function LibraryTypeDetails({
  item,
  screen,
  resources = [],
  sourceText = '',
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
  onNavigateToEntity,
  onBackToParent,
  onSaveToLibrary,
  savedChildNote = null,
  savingToLibrary = false,
  onOpenSavedNote,
  onOpenParent,
  onOpenLibraryItem,
  onSaveAllNotes,
  savedSourceRefs = null,
  savingAllNotes = false,
}) {
  const Screen = SCREENS[screen] || SCREENS.article
  const slides =
    item && !item.synthetic && screen !== 'video' && screen !== 'post' && screen !== 'article'
      ? extractMobileMediaSlides(item, api)
      : []

  return (
    <>
      {slides.length > 1 && (
        <div style={{ padding: '8px 16px 6px' }}>
          <MobileCarouselViewer slides={slides} title={item.title} borderRadius={20} maxHeight="50vh" />
        </div>
      )}
      <Screen
        item={item}
        screen={screen}
        resources={resources}
        sourceText={sourceText}
        isEnriching={isEnriching}
        onUpdate={onUpdate}
        onOpenLink={onOpenLink}
        onReEnrich={onReEnrich}
        showToast={showToast}
        onNavigateToEntity={onNavigateToEntity}
        onBackToParent={onBackToParent}
        onSaveToLibrary={onSaveToLibrary}
        savedChildNote={savedChildNote}
        savingToLibrary={savingToLibrary}
        onOpenSavedNote={onOpenSavedNote}
        onOpenParent={onOpenParent}
        onOpenLibraryItem={onOpenLibraryItem}
        onSaveAllNotes={onSaveAllNotes}
        savedSourceRefs={savedSourceRefs}
        savingAllNotes={savingAllNotes}
      />
    </>
  )
}
