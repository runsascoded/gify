import { proxyMedia } from '../../server/gphotos-media'

export const onRequestGet = ({ request }: { request: Request }) => proxyMedia(request)
