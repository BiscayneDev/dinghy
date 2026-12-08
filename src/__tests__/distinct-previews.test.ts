import * as React from 'react'
;(globalThis as unknown as {React:unknown}).React=React
import {describe,it,expect,vi,afterEach} from 'vitest'
const {publish,update,preview,verify}=vi.hoisted(()=>({publish:vi.fn(),update:vi.fn(),preview:vi.fn(),verify:vi.fn()}))
vi.mock('@/lib/files/share',()=>({publishSite:publish,updateSite:update,shareEnabled:()=>true,revokeSite:vi.fn()}))
vi.mock('@/lib/spectrum/plans',()=>({rememberFile:async()=>{},findFile:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createServerClient:()=>({})}))
vi.mock('@/lib/files/photos',()=>({attachPhotos:vi.fn()}))
vi.mock('@/lib/brand/surface-preview',()=>({renderSurfacePreview:preview}))
vi.mock('@/lib/files/imagery',async(orig)=>({...await orig<typeof import('@/lib/files/imagery')>(),verifyShareMetadata:verify}))
import {fileToolsFor} from '@/lib/files/tool'
import {bodyDescription,renderHtml} from '@/lib/files/render'
import type {UserContext} from '@/lib/llm/types'
const site={url:'https://harbor-private.here.now/',slug:'harbor-private',versionId:'v1',expiresAt:'2030-01-01T00:00:00Z'}
const input={title:'Harbor notes',format:'html',body:'## Plan\nTwo quiet days by the fictional harbor, with a long lunch.'}
afterEach(()=>{vi.resetAllMocks()})
describe('page description comes from the page',()=>{
 it('uses the first prose line, not headings, tables or markup',()=>{expect(bodyDescription('# Title\n\n| a | b |\n|---|---|\n**Two** quiet days at the [harbor](https://x.test) with lunch.\nSecond line')).toBe('Two quiet days at the harbor with lunch.')})
 it('never reads data blocks',()=>{expect(bodyDescription(':::stay\nHarbor Inn | $1 | 4 | x | y | https://evil.test/a.jpg\n:::\nA real sentence after the block, long enough.')).toBe('A real sentence after the block, long enough.')})
 it('trims long lines and returns null when there is no prose',()=>{expect(bodyDescription('word '.repeat(80))!.length).toBeLessThanOrEqual(156);expect(bodyDescription('## Only heading\n---')).toBe('Only heading');expect(bodyDescription('## Hotels\n12:30pm (est): Museum, about 120 min stated on the page\n## Dinner')).toBe('Hotels · Dinner');expect(bodyDescription('---\n|')).toBeNull();expect(bodyDescription(undefined)).toBeNull()})
 it('two untitled-subtitle pages get different descriptions; subtitle still wins',()=>{const a=renderHtml({title:'A',body:'First fictional plan for the month of May.'});const b=renderHtml({title:'B',body:'Second fictional plan for the month of June.'});expect(a).toContain('content="First fictional plan for the month of May."');expect(b).toContain('content="Second fictional plan for the month of June."');expect(renderHtml({title:'C',subtitle:'Chosen subtitle',body:'Ignored body.'})).toContain('content="Chosen subtitle"');expect(renderHtml({title:'D',body:'##'})).toContain('content="Made by Dinghy."')})
})
describe('private pages get neutral art and neutral metadata',()=>{
 const priv={userId:'fictional',tokens:{},photosOk:false} as UserContext
 const setup=()=>{publish.mockResolvedValue(site);update.mockResolvedValue(undefined);verify.mockResolvedValue(true);preview.mockResolvedValue({bytes:Buffer.from('chat-card'),route:'content_summary'});return fileToolsFor()}
 const sub={...input,subtitle:'Fictional sensitive subtitle'}
 it('description carries no page content, even when a subtitle exists',async()=>{const set=setup();await set.tools[0].execute(sub,priv);const html=publish.mock.calls[0][0][0].bytes.toString();expect(html).toContain('<meta name="description" content="Made by Dinghy.">');const meta=(html.match(/<meta[^>]*>/g)||[]).join('');expect(meta).not.toContain('Fictional sensitive subtitle');expect(meta).not.toContain('Two quiet days')})
 it('hosts bundled brand art as og.jpg with no title or summary rendered into it',async()=>{const set=setup();await set.tools[0].execute(sub,priv);await set.files()[0].enrichImagery?.();expect(preview).not.toHaveBeenCalledWith(expect.anything(),'og',expect.anything(),expect.anything());const files=update.mock.calls[0][1];const art=files.find((f:{path:string})=>f.path==='og.jpg');expect(art.contentType).toBe('image/jpeg');expect(art.bytes.subarray(0,2).toString('hex')).toBe('ffd8');expect(files.map((f:{path:string})=>f.path)).not.toContain('og.png');const html=files[0].bytes.toString();expect(html).toContain('property="og:image" content="https://harbor-private.here.now/og.jpg"');expect(html).toContain('content="Made by Dinghy."');expect(html).not.toContain('og:video');expect(set.files()[0].imagery).toMatchObject({share:'ready',reason:'privacy_gate'})})
 it('a failed write keeps the settled page',async()=>{const set=setup();update.mockRejectedValue(Error('fictional'));await set.tools[0].execute(input,priv);await set.files()[0].enrichImagery?.();expect(set.files()[0].hosted).toEqual(site);expect(set.files()[0].imagery?.reason).toBe('enrichment_failed')})
})
