import { siteName } from './web-page-client'

// Names the site a material was read from and opens the page in a new tab.
export function SourceSite({ url }: { url: string }) {
  return <a className="source-site" href={url} target="_blank" rel="noopener noreferrer" aria-label={`打开原网页（${siteName(url)}）`}>
    {siteName(url)}</a>
}
