import { AI_NOTE, FEATURED_PROJECTS } from '../data/featuredProjects';
import floodfusion from './assets/projects/floodfusion.webp';
import lacasitaos from './assets/projects/lacasitaos.webp';
import mdlearn from './assets/projects/mdlearn.webp';
import scinet from './assets/projects/scinet.webp';
import terraIncerta from './assets/projects/terra-incerta.webp';

const IMAGES = new Map([
  ['floodfusion', floodfusion],
  ['lacasitaos', lacasitaos],
  ['mdlearn', mdlearn],
  ['scinet', scinet],
  ['terra-incerta', terraIncerta],
]);

/** Every screenshot is saved at this size, so the card does not jump while they load. */
const IMAGE_WIDTH = 1200;
const IMAGE_HEIGHT = 675;

/**
 * A planet's projects as a picture, a name, one sentence and a link. The
 * terminal beside them has the details.
 *
 * @param {{ stopId: string }} props
 */
const FeaturedProjects = ({ stopId }) => (
  <>
    <ul className="featured">
      {FEATURED_PROJECTS.filter(({ stops }) => stops.includes(stopId)).map(({ id, name, sentence, url, alt }) => (
        <li key={id}>
          <a href={url} target="_blank" rel="noopener noreferrer">
            <img src={IMAGES.get(id)} alt={alt} width={IMAGE_WIDTH} height={IMAGE_HEIGHT} decoding="async" />
            <strong>
              {name} <span aria-hidden="true">↗</span>
            </strong>
            <span className="featured-sentence">{sentence}</span>
          </a>
        </li>
      ))}
    </ul>
    <p className="featured-note">{AI_NOTE}</p>
  </>
);

export default FeaturedProjects;
