import { AI_NOTE, EARTH_PROJECT, FEATURED_PROJECTS } from '../data/featuredProjects';
import lacasitaos from './assets/projects/lacasitaos.webp';
import mdlearn from './assets/projects/mdlearn.webp';
import scinet from './assets/projects/scinet.webp';

const IMAGES = new Map([
  ['lacasitaos', lacasitaos],
  ['mdlearn', mdlearn],
  ['scinet', scinet],
]);

/** Every screenshot is saved at this size, so the panel does not jump while they load. */
const IMAGE_WIDTH = 1200;
const IMAGE_HEIGHT = 675;

/**
 * The top of the Mars panel: three projects as one sentence, a link and a
 * screenshot, then a one-line pointer to the project that lives on Earth.
 *
 * @param {{ onSelect: (id: string) => void }} props
 */
const FeaturedProjects = ({ onSelect }) => (
  <div className="map-projects">
    <ul>
      {FEATURED_PROJECTS.map(({ id, name, sentence, url, linkLabel, alt }) => (
        <li key={id} className="map-project">
          <h3>{name}</h3>
          <p>{sentence}</p>
          <a href={url} target="_blank" rel="noopener noreferrer">
            {linkLabel}
          </a>
          <img src={IMAGES.get(id)} alt={alt} width={IMAGE_WIDTH} height={IMAGE_HEIGHT} decoding="async" />
        </li>
      ))}
    </ul>
    <p className="map-projects-earth">
      {EARTH_PROJECT}, my flood maps from satellite radar, has its own planet:{' '}
      <button type="button" className="map-cmd" onClick={() => onSelect('earth')}>
        go to Earth
      </button>
    </p>
    <p className="map-projects-note">{AI_NOTE}</p>
  </div>
);

export default FeaturedProjects;
