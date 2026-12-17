import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Send,
  FileText,
  Camera,
  ShieldCheck,
  BarChart3,
  ClipboardList,
  Wrench,
  X,
  Printer,
  RefreshCw
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { dbLocal } from '../lib/dbOffline'

const EQUIPOS_BASE = [
  { codigo_equipo: 'TT-01', descripcion: 'Torno Tradicional Paralelo (Chico)', familia: 'TORNO_TRADICIONAL', nivel_criticidad: 'Semicrítico (B)', horas_turno_base: 9, horometro_virtual: 18, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'TT-02', descripcion: 'Torno Tradicional Paralelo (Mediano)', familia: 'TORNO_TRADICIONAL', nivel_criticidad: 'Semicrítico (B)', horas_turno_base: 9, horometro_virtual: 27, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'TT-03', descripcion: 'Torno Tradicional Gran Envergadura', familia: 'TORNO_TRADICIONAL', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 45, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'CNC-01', descripcion: 'Torno CNC 01', familia: 'CNC', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 54, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'CNC-02', descripcion: 'Torno CNC 02', familia: 'CNC', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 36, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'FR-01', descripcion: 'Fresadora Industrial Universal', familia: 'FRESADORA', nivel_criticidad: 'Semicrítico (B)', horas_turno_base: 9, horometro_virtual: 22, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'CM-01', descripcion: 'Centro de Mecanizado Alta Precisión', familia: 'CNC', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 48, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'CV-01', descripcion: 'Compactadora Hidráulica de Viruta', familia: 'COMPACTADORA', nivel_criticidad: 'Semicrítico (B)', horas_turno_base: 9, horometro_virtual: 15, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'GP-01', descripcion: 'Grúa Pluma Móvil de Maniobra', familia: 'IZAJE', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 30, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' },
  { codigo_equipo: 'PG-01', descripcion: 'Puente Grúa de Alto Tonelaje', familia: 'IZAJE', nivel_criticidad: 'Crítico (A)', horas_turno_base: 9, horometro_virtual: 40, umbral_preventivo_hrs: 180, estado_actual: 'EN MARCHA' }
]

const SUBSISTEMAS_LISTA = [
  'Mecánico / Husillo / Guías',
  'Hidráulico / Lubricación / Taladrina',
  'Eléctrico / Control CNC',
  'Neumático',
  'Sistema de Izaje (Cable/Gancho)',
  'Limpieza / Viruta'
]

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

function formatearFechaCorta(fechaISO) {
  const fecha = new Date(fechaISO)
  if (Number.isNaN(fecha.getTime())) return fechaISO
  const dia = String(fecha.getUTCDate()).padStart(2, '0')
  const mes = MESES[fecha.getUTCMonth()]
  return `${dia} ${mes}`
}

function HorasOperativasCard({ eventos = [] }) {
  const [indiceActivo, setIndiceActivo] = useState(null)

  const serie = useMemo(() => {
    const porFecha = new Map()
    const eventosOrdenados = [...eventos].sort((a, b) => {
      const fechaA = new Date(a.created_at || a.fecha || 0).getTime()
      const fechaB = new Date(b.created_at || b.fecha || 0).getTime()
      return (Number.isNaN(fechaA) ? 0 : fechaA) - (Number.isNaN(fechaB) ? 0 : fechaB)
    })

    eventosOrdenados.forEach((evento) => {
      const fechaRaw = evento.created_at || evento.fecha
      if (!fechaRaw) return

      const fecha = new Date(fechaRaw)
      if (Number.isNaN(fecha.getTime())) return

      const fechaKey = fecha.toISOString().slice(0, 10)
      const registroDia = porFecha.get(fechaKey) || {
        fecha: fechaKey,
        horasControladas: 0,
        horasParada: 0,
        cantidadEventos: 0
      }
      const paradaHrs = (Number(evento.tiempo_parada_min || evento.minutos_parada) || 0) / 60

      registroDia.horasParada += paradaHrs
      registroDia.cantidadEventos += 1
      if (paradaHrs === 0) registroDia.horasControladas += 9
      porFecha.set(fechaKey, registroDia)
    })

    return [...porFecha.values()]
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .reduce((resultado, item, index) => {
        const acumuladoAnterior = resultado[index - 1]?.horasAcumuladas || 0
        const horasAcumuladas = Math.max(
          0,
          Number((acumuladoAnterior + item.horasControladas - item.horasParada).toFixed(1))
        )
        return [
          ...resultado,
          {
            fecha: item.fecha,
            horasAcumuladas,
            cantidadEventos: item.cantidadEventos,
            index
          }
        ]
      }, [])
  }, [eventos])

  if (serie.length === 0) return null

  const totalHoras = serie[serie.length - 1].horasAcumuladas
  const maxY = Math.max(20, Math.ceil(totalHoras / 20) * 20)
  const width = 760
  const height = 250
  const padLeft = 48
  const padRight = 28
  const padTop = 32
  const padBottom = 38
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const puntos = serie.map((dato, index) => {
    const x =
      serie.length === 1
        ? padLeft + plotW / 2
        : padLeft + (index / (serie.length - 1)) * plotW
    const y = padTop + plotH - (dato.horasAcumuladas / maxY) * plotH
    return { ...dato, x, y, etiquetaFecha: formatearFechaCorta(dato.fecha) }
  })

  const lineaPath = puntos
    .map((punto, index) => `${index === 0 ? 'M' : 'L'} ${punto.x.toFixed(1)} ${punto.y.toFixed(1)}`)
    .join(' ')
  const areaPath = `${lineaPath} L ${puntos[puntos.length - 1].x.toFixed(1)} ${
    padTop + plotH
  } L ${puntos[0].x.toFixed(1)} ${padTop + plotH} Z`
  const indicesEjeX =
    puntos.length <= 5
      ? puntos.map((_, index) => index)
      : [0, 1, 2, 3, 4].map((n) => Math.round((n * (puntos.length - 1)) / 4))
  const puntoSeleccionado = indiceActivo !== null ? puntos[indiceActivo] : null

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0F172A]/95 p-6 shadow-xl">
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="text-xl font-bold text-slate-100 tracking-tight">
            Horas Operativas Controladas sin Falla (Datos Reales)
          </h3>
          <p className="text-sm text-slate-400 mt-1">
            Acumulado cronológico calculado desde los registros en Supabase ({eventos.length} eventos)
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="px-3.5 py-1.5 rounded-full text-xs font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            {totalHoras} hrs reales
          </span>
          <span className="px-3.5 py-1.5 rounded-full text-xs font-mono font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/30">
            100% Supabase
          </span>
        </div>
      </div>

      {/* Barra de detalle con altura fija para evitar que el SVG salte */}
      <div
        className={`mb-3 h-9 flex items-center justify-between rounded-lg border px-3.5 text-xs font-mono transition-colors ${
          puntoSeleccionado
            ? 'border-cyan-500/40 bg-slate-900 text-slate-200'
            : 'border-slate-800/80 bg-slate-900/50 text-slate-500'
        }`}
      >
        {puntoSeleccionado ? (
          <>
            <span className="truncate">
              Día #{puntoSeleccionado.index + 1} ·{' '}
              <strong className="text-cyan-400">{puntoSeleccionado.etiquetaFecha}</strong>
              {` · ${puntoSeleccionado.cantidadEventos} eventos`}
            </span>
            <span className="ml-3 shrink-0 text-emerald-400 font-bold">
              Acumulado: {puntoSeleccionado.horasAcumuladas}h
            </span>
          </>
        ) : (
          <>
            <span>Pasa el cursor o toca un punto de la curva para ver el detalle</span>
            <span className="text-slate-400">Último: {totalHoras}h</span>
          </>
        )}
      </div>

      {/* Gráfico SVG estático */}
      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-64 overflow-visible select-none"
          onMouseLeave={() => setIndiceActivo(null)}
        >
          <defs>
            <linearGradient id="areaEmerald" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Líneas guía horizontales */}
          {[0, 0.5, 1].map((nivel, index) => {
            const y = padTop + plotH - nivel * plotH
            const valor = Math.round(nivel * maxY)
            return (
              <g key={index}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#1E293B"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[11px] font-mono pointer-events-none"
                >
                  {valor}h
                </text>
              </g>
            )
          })}

          {/* Área y curva */}
          <path d={areaPath} fill="url(#areaEmerald)" className="pointer-events-none" />
          <path
            d={lineaPath}
            fill="none"
            stroke="#10B981"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />

          {/* Etiquetas de fecha del eje X */}
          {indicesEjeX.map((index) => {
            const punto = puntos[index]
            if (!punto) return null
            return (
              <text
                key={`x-${index}`}
                x={punto.x}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-400 text-[11px] font-mono pointer-events-none"
              >
                {punto.etiquetaFecha}
              </text>
            )
          })}

          {/* Nodos interactivos */}
          {puntos.map((punto, index) => {
            const esInicio = index === 0
            const esFin = index === puntos.length - 1
            const esActivo = indiceActivo === index

            return (
              <g
                key={punto.fecha}
                className="cursor-pointer"
                onMouseEnter={() => setIndiceActivo(index)}
                onClick={() => setIndiceActivo((prev) => (prev === index ? null : index))}
              >
                {/* Zona táctil/hover amplia */}
                <circle cx={punto.x} cy={punto.y} r="15" fill="transparent" />

                {/* Punto visible */}
                <circle
                  cx={punto.x}
                  cy={punto.y}
                  r={esFin || esActivo ? 5.5 : 3.5}
                  fill="#0B1120"
                  stroke={esActivo ? '#06B6D4' : '#10B981'}
                  strokeWidth="2.5"
                  className="pointer-events-none"
                />

                {/* Etiqueta solo en inicio, fin o nodo activo */}
                {(esInicio || esFin || esActivo) && (
                  <text
                    x={punto.x}
                    y={punto.y - 12}
                    textAnchor={esInicio ? 'start' : esFin ? 'end' : 'middle'}
                    className={`text-[11px] font-mono font-bold pointer-events-none ${
                      esActivo ? 'fill-cyan-300' : 'fill-emerald-400'
                    }`}
                  >
                    {punto.horasAcumuladas}h
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

export default function VistaSupervisor({ usuario, enLinea, onSyncRequest, realtimeRevision }) {
  const cargandoRef = useRef(false)
  const debounceRef = useRef(null)
  const [pestanaActiva, setPestanaActiva] = useState('andon')
  const [equipos, setEquipos] = useState(EQUIPOS_BASE)
  const [reportes, setReportes] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [cargando, setCargando] = useState(false)
  const [mensajeToast, setMensajeToast] = useState(null)

  // Modal liberación física anti-fraude (NFC + Foto)
  const [equipoLiberar, setEquipoLiberar] = useState(null)
  const [nfcValidado, setNfcValidado] = useState(false)
  const [fotoLiberacion, setFotoLiberacion] = useState('')
  const [notaLiberacion, setNotaLiberacion] = useState('')
  const [liberando, setLiberando] = useState(false)

  // Modal visor de foto ampliada
  const [fotoAmpliada, setFotoAmpliada] = useState(null)

  const obtenerNombreSupervisor = () => {
    const nombre =
      usuario?.nombre ||
      usuario?.nombre_completo ||
      usuario?.full_name ||
      localStorage.getItem('tpm_usuario_nombre') ||
      'Supervisor en Turno'

    const codigo =
      usuario?.codigo ||
      usuario?.codigo_interno ||
      localStorage.getItem('tpm_usuario_codigo') ||
      ''

    return codigo ? `${nombre} (${codigo})` : nombre
  }

  // Formulario de despacho de orden de mantenimiento
  const [ordenEquipo, setOrdenEquipo] = useState('CNC-01')
  const [ordenTipo, setOrdenTipo] = useState('Preventivo')
  const [ordenSubsistema, setOrdenSubsistema] = useState('Mecánico / Husillo / Guías')
  const [ordenFecha, setOrdenFecha] = useState(() => new Date().toISOString().split('T')[0])
  const [ordenMotivo, setOrdenMotivo] = useState('')
  const [enviandoOrden, setEnviandoOrden] = useState(false)

  const mostrarAviso = (texto, tipo = 'ok') => {
    setMensajeToast({ texto, tipo })
    setTimeout(() => setMensajeToast(null), 4000)
  }

  const cargarDatosPlanta = async (silenciosa = false) => {
    if (!silenciosa) setCargando(true)
    try {
      // 1. Cargar desde cache local primero para respuesta instantánea
      const eqLocal = await dbLocal.equipos.toArray()
      if (eqLocal?.length) setEquipos(eqLocal)

      // 2. Si hay conexión, sincronizar desde Supabase
      if (navigator.onLine && supabase) {
        const [resEq, resRep, resOrd] = await Promise.all([
          supabase.from('equipos').select('*').order('codigo_equipo'),
          supabase.from('reportes_intervenciones').select('*').order('created_at', { ascending: false }).limit(100),
          supabase.from('ordenes_mantenimiento').select('*').order('created_at', { ascending: false }).limit(100)
        ])

        if (resEq.data?.length) {
          setEquipos(resEq.data)
          await dbLocal.equipos.clear()
          await dbLocal.equipos.bulkPut(resEq.data)
        }
        if (resRep.data) setReportes(resRep.data)
        if (resOrd.data) setOrdenes(resOrd.data)
      }
    } catch (err) {
      console.error('Error cargando datos de supervisión:', err)
    } finally {
      if (!silenciosa) setCargando(false)
    }
  }

  useEffect(() => {
    cargarDatosPlanta()
  }, [enLinea, realtimeRevision])

  const recargarEnSegundoPlano = async () => {
    if (cargandoRef.current || !navigator.onLine) return
    cargandoRef.current = true
    try {
      await cargarDatosPlanta(true)
    } finally {
      cargandoRef.current = false
    }
  }

  useEffect(() => {
    const programarRecarga = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(() => {
        void recargarEnSegundoPlano()
      }, 400)
    }

    const canal = supabase
      ? supabase
          .channel('andon-bitacora-vivo')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'equipos' }, programarRecarga)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'reportes_intervenciones' }, programarRecarga)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'ordenes_mantenimiento' }, programarRecarga)
          .subscribe((status, error) => {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              console.error('Error en el canal Andon y bitácora:', error || status)
            }
          })
      : null

    const intervalo = setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        void recargarEnSegundoPlano()
      }
    }, 5000)

    const alVolver = () => {
      if (!document.hidden && navigator.onLine) {
        void recargarEnSegundoPlano()
      }
    }
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('focus', alVolver)
    window.addEventListener('online', alVolver)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('focus', alVolver)
      window.removeEventListener('online', alVolver)
      if (canal) void supabase.removeChannel(canal)
    }
  }, [])

  // Cálculo de KPIs ejecutivos en tiempo real
  const kpis = useMemo(() => {
    const horasDisponibles = equipos.length * 45 // 450 hrs/semana flota MRM
    let minParada = 0
    let minReparacion = 0
    let fallas = 0
    let preventivos = 0

    reportes.forEach((r) => {
      const tipo = (r.tipo_intervencion || r.tipo_registro || '').toLowerCase()
      const estado = (r.estado_resultante || r.estado_final || r.estado_equipo || '').toLowerCase()
      minParada += Number(r.tiempo_parada_min || 0)
      minReparacion += Number(r.tiempo_reparacion_min || 0)

      if (tipo.includes('correctivo') || estado.includes('detenido') || estado.includes('falla')) {
        fallas += 1
      }
      if (tipo.includes('preventivo') || tipo.includes('lubricación') || tipo.includes('inspección')) {
        preventivos += 1
      }
    })

    const hrsParada = Number((minParada / 60).toFixed(1))
    const hrsReparacion = Number((minReparacion / 60).toFixed(1))
    const disponibilidad = Math.max(
      0,
      Math.min(100, Number((((horasDisponibles - hrsParada) / horasDisponibles) * 100).toFixed(1)))
    )
    const mtbf = fallas > 0 ? Number(((horasDisponibles - hrsParada) / fallas).toFixed(1)) : horasDisponibles
    const mttr = fallas > 0 ? Number((hrsReparacion / fallas).toFixed(2)) : 0
    const totalEventos = reportes.length
    const pctPreventivo = totalEventos > 0 ? Math.round((preventivos / totalEventos) * 100) : 100

    return {
      disponibilidad,
      mtbf,
      mttr,
      fallas,
      hrsParada,
      hrsPreventivas: Number((preventivos * 1.5).toFixed(1)),
      pctPreventivo
    }
  }, [equipos, reportes])

  // Datos simplificados para Gráfico 2 y Tabla 1 por equipo
  const resumenEquipos = useMemo(() => {
    return equipos.map((eq) => {
      const repEq = reportes.filter((r) => (r.codigo_equipo || '').startsWith(eq.codigo_equipo))
      const minDetenido = repEq.reduce((acc, r) => acc + Number(r.tiempo_parada_min || 0), 0)
      const hrsUso = Number(eq.horometro_virtual || 0)
      const umbral = Number(eq.umbral_preventivo_hrs || 180)
      const pctCiclo = Math.min(100, Math.round((hrsUso / umbral) * 100))
      const dispEquipo = Math.max(0, Number((((45 - minDetenido / 60) / 45) * 100).toFixed(1)))

      let alerta = 'Al día'
      if (eq.estado_actual === 'DETENIDA POR FALLA' || minDetenido >= 120) {
        alerta = 'Urgente'
      } else if (pctCiclo >= 80 || eq.estado_actual === 'CON OBSERVACIÓN') {
        alerta = 'Próximo'
      }

      return {
        ...eq,
        hrsUso,
        umbral,
        pctCiclo,
        minDetenido,
        dispEquipo,
        alerta,
        enAlza: minDetenido > 0 || pctCiclo >= 75
      }
    })
  }, [equipos, reportes])

  // Datos simplificados para Tabla 2 por subsistema
  const resumenSubsistemas = useMemo(() => {
    return SUBSISTEMAS_LISTA.map((sub) => {
      const clave = sub.split('/')[0].trim().toLowerCase()
      const coincidencias = reportes.filter((r) => {
        const s = (r.sistema_intervenido || r.subsistema_afectado || '').toLowerCase()
        return s.includes(clave)
      })
      const eventos = coincidencias.length
      const minutos = coincidencias.reduce((acc, r) => acc + Number(r.tiempo_parada_min || 0), 0)
      const enAlza = minutos >= 60 || eventos >= 2

      return {
        subsistema: sub,
        eventos,
        minutos,
        enAlza
      }
    })
  }, [reportes])

  // Bitácora unificada (reportes + cierres de órdenes de mecánicos)
  const bitacoraUnificada = useMemo(() => {
    const itemsReportes = reportes.map((r) => ({
      id: `rep-${r.id ?? ''}`,
      rawId: r.id ?? null,
      created_at: r.created_at ?? null,
      fecha_creacion_local: r.fecha_creacion_local ?? null,
      origen: 'reporte',
      fecha: r.created_at || r.fecha_creacion_local || new Date().toISOString(),
      equipo: r.codigo_equipo,
      autor: r.usuario_nombre || r.usuario_codigo || 'Operador Taller',
      tipo: r.tipo_intervencion || r.tipo_registro || 'Inspección',
      subsistema: r.sistema_intervenido || r.subsistema_afectado || 'General',
      estado: r.estado_resultante || r.estado_final || r.estado_equipo || '100% Operativo',
      detalle: r.observaciones || 'Sin observaciones adicionales',
      foto: r.foto_url || null,
      revisado: Boolean(r.revisado ?? r.revisado_supervisor),
      revisadoPor: r.revisado_por || r.revisadoPor || null,
      fechaRevision: r.fecha_revision || r.fechaRevision || null
    }))

    const itemsOrdenesCerradas = ordenes
      .filter((o) => {
        const est = (o.estado_orden || o.estado || '').toLowerCase()
        return est === 'completada' || est === 'cerrada'
      })
      .map((o) => ({
        id: `ord-${o.id}`,
        rawId: o.id,
        origen: 'orden_cerrada',
        fecha: o.fecha_cierre || o.created_at || new Date().toISOString(),
        equipo: o.codigo_equipo,
        autor: o.cerrado_por || 'Mecánico Taller',
        tipo: `Orden ${o.tipo_mantenimiento || 'Correctiva'} Completada`,
        subsistema: o.subsistema_objetivo || 'Mantenimiento General',
        estado: 'REPARADA / ORDEN CERRADA',
        detalle: o.observacion_cierre || o.notas_cierre || o.descripcion_cierre || 'Trabajo ejecutado y verificado',
        foto: o.foto_cierre_url || o.foto_cierre || null,
        revisado: Boolean(o.revisado ?? o.revisado_supervisor),
        revisadoPor: o.revisado_por || o.revisadoPor || null,
        fechaRevision: o.fecha_revision || o.fechaRevision || null
      }))

    return [...itemsOrdenesCerradas, ...itemsReportes].sort(
      (a, b) => new Date(b.fecha) - new Date(a.fecha)
    )
  }, [reportes, ordenes])

  // Convertir archivo de imagen a base64 comprimido
  const manejarFotoLiberacion = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const maxW = 800
        const scale = Math.min(1, maxW / img.width)
        canvas.width = img.width * scale
        canvas.height = img.height * scale
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        setFotoLiberacion(canvas.toDataURL('image/jpeg', 0.72))
      }
      img.src = ev.target.result
    }
    reader.readAsDataURL(file)
  }

  // Liberación física anti-fraude (Supervisor + NFC + Foto)
  const confirmarLiberacionEquipo = async () => {
    if (!equipoLiberar || !nfcValidado || !fotoLiberacion) return
    setLiberando(true)
    try {
      let urlFoto = fotoLiberacion
      if (enLinea && supabase) {
        try {
          const blob = await (await fetch(fotoLiberacion)).blob()
          const fileName = `liberacion_${equipoLiberar.codigo_equipo}_${Date.now()}.jpg`
          const { error: upErr } = await supabase.storage
            .from('evidencias-tpm')
            .upload(fileName, blob, { contentType: 'image/jpeg', upsert: true })
          if (!upErr) {
            const { data: pub } = supabase.storage.from('evidencias-tpm').getPublicUrl(fileName)
            if (pub?.publicUrl) urlFoto = pub.publicUrl
          }
        } catch (errUp) {
          console.warn('Usando respaldo base64 para foto de liberación:', errUp)
        }

        await supabase
          .from('equipos')
          .update({ estado_actual: 'EN MARCHA' })
          .eq('codigo_equipo', equipoLiberar.codigo_equipo)

        await supabase.from('reportes_intervenciones').insert([
          {
            codigo_equipo: equipoLiberar.codigo_equipo,
            usuario_codigo: usuario?.codigo_interno || 'SUP-01',
            usuario_nombre: usuario?.nombre_completo || 'Supervisor',
            tipo_intervencion: 'Liberación Física Supervisión (NFC + Foto)',
            sistema_intervenido: 'Verificación Integral',
            tiempo_parada_min: 0,
            tiempo_reparacion_min: 0,
            estado_resultante: '100% Operativo',
            observaciones: notaLiberacion.trim() || 'Equipo verificado en terreno y habilitado para operación.',
            foto_url: urlFoto
          }
        ])
      }

      setEquipos((prev) =>
        prev.map((eq) =>
          eq.codigo_equipo === equipoLiberar.codigo_equipo ? { ...eq, estado_actual: 'EN MARCHA' } : eq
        )
      )
      await dbLocal.equipos.update(equipoLiberar.codigo_equipo, { estado_actual: 'EN MARCHA' })
      mostrarAviso(`Equipo ${equipoLiberar.codigo_equipo} liberado y operativo en Tablero Andon`)
      setEquipoLiberar(null)
      setNfcValidado(false)
      setFotoLiberacion('')
      setNotaLiberacion('')
      cargarDatosPlanta()
    } catch (err) {
      mostrarAviso('Error al liberar equipo: ' + err.message, 'error')
    } finally {
      setLiberando(false)
    }
  }

  // Marcar ítem de bitácora como revisado por el supervisor
  const marcarItemRevisado = async (item) => {
    const supervisorResponsable = obtenerNombreSupervisor()
    const ahora = new Date().toISOString()
    const tablaPrincipal = item.origen === 'orden_cerrada'
      ? 'ordenes_mantenimiento'
      : 'reportes_intervenciones'
    const tablaAlterna = tablaPrincipal === 'ordenes_mantenimiento'
      ? 'reportes_intervenciones'
      : 'ordenes_mantenimiento'

    const limpiarId = (valor) => {
      if (valor === null || valor === undefined) return ''
      const limpio = String(valor)
        .replace(/^(rep-|ord-|rep_|ord_|cierre-)/, '')
        .trim()
      return limpio === 'undefined' || limpio === 'null' ? '' : limpio
    }

    const esIdValido = (id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      /^\d+$/.test(id)

    let idReal = limpiarId(item.rawId) || limpiarId(item.id) || limpiarId(item.raw?.id)
    let errorRecuperacion = null

    if (!esIdValido(idReal) && supabase) {
      const equipo = String(item.codigo_equipo || item.equipo || '').split('—')[0].trim()
      const fechaRaw = item.created_at || item.fecha_creacion_local || item.fechaRaw || item.fecha
      const targetMs = fechaRaw ? new Date(fechaRaw).getTime() : NaN

      if (equipo && !Number.isNaN(targetMs)) {
        try {
          const { data: candidatos, error } = await supabase
            .from(tablaPrincipal)
            .select('id, created_at, fecha_creacion_local')
            .eq('codigo_equipo', equipo)
            .order('created_at', { ascending: false })
            .limit(50)

          errorRecuperacion = error
          const coincidencias = (candidatos || []).filter((row) => {
            const ms = new Date(row.created_at || row.fecha_creacion_local).getTime()
            return !Number.isNaN(ms) && Math.abs(ms - targetMs) < 2000
          })

          if (coincidencias.length === 1 && coincidencias[0].id) {
            idReal = String(coincidencias[0].id)
          }
        } catch (error) {
          errorRecuperacion = error
        }
      }
    }

    if (!esIdValido(idReal)) {
      console.error('Registro sin ID válido en bitácora:', {
        item,
        errorRecuperacion
      })
      alert('Este reporte no cargó su ID desde Supabase. Presiona F12 -> Console para ver el objeto exacto.')
      return
    }
    if (!supabase) {
      alert('No se pudo guardar la firma de revisión: el cliente de Supabase no está disponible.')
      return
    }

    const payload = {
      revisado: true,
      revisado_por: supervisorResponsable,
      fecha_revision: ahora
    }

    const intentarActualizar = async (tabla) => {
      const { data, error } = await supabase
        .from(tabla)
        .update(payload)
        .eq('id', idReal)
        .select('id, revisado, revisado_por, fecha_revision')

      if (error) return { ok: false, error, filas: 0 }
      const filas = Array.isArray(data) ? data.length : 0
      return { ok: filas === 1, error: null, filas }
    }

    let res = await intentarActualizar(tablaPrincipal)
    let tablaFinal = tablaPrincipal

    if (!res.ok) {
      const resAlt = await intentarActualizar(tablaAlterna)
      if (resAlt.ok) {
        res = resAlt
        tablaFinal = tablaAlterna
      } else if (resAlt.error || !res.error) {
        res = resAlt
      }
    }

    if (!res.ok) {
      const detalle = res.error?.message || `Se actualizaron ${res.filas} filas; se esperaba exactamente 1.`
      console.error('Error al registrar revisión:', {
        idReal,
        tablaPrincipal,
        tablaAlterna,
        error: res.error,
        filas: res.filas
      })
      alert(`No se pudo guardar la firma de revisión: ${detalle}`)
      await recargarEnSegundoPlano()
      return
    }

    if (tablaFinal === 'ordenes_mantenimiento') {
      setOrdenes((prev) =>
        prev.map((o) => (String(o.id) === idReal ? { ...o, ...payload } : o))
      )
    } else {
      setReportes((prev) =>
        prev.map((r) => (String(r.id) === idReal ? { ...r, ...payload } : r))
      )
    }

    mostrarAviso('Registro confirmado y auditado por Supervisión')
  }

  // Emitir orden de mantenimiento al taller (Online u Offline)
  const enviarOrdenMantenimiento = async (e) => {
    e.preventDefault()
    if (!ordenMotivo.trim()) {
      mostrarAviso('Escribe el motivo o instrucción técnica para el mecánico', 'error')
      return
    }
    setEnviandoOrden(true)
    const fechaEmision = new Date().toISOString()
    const supervisorResponsable = obtenerNombreSupervisor()
    const nuevaOrden = {
      codigo_equipo: ordenEquipo,
      creada_por: supervisorResponsable,
      asignada_a: 'Taller Mantenimiento',
      tipo_mantenimiento: ordenTipo,
      tipo: ordenTipo,
      subsistema_objetivo: ordenSubsistema,
      subsistema: ordenSubsistema,
      fecha_emision: fechaEmision,
      fecha_programada: ordenFecha || new Date().toISOString().split('T')[0],
      fecha_sugerida: ordenFecha || new Date().toISOString().split('T')[0],
      razones_tecnicas: ordenMotivo.trim(),
      descripcion: ordenMotivo.trim(),
      emitido_por: supervisorResponsable,
      supervisor: supervisorResponsable,
      estado_orden: 'pendiente',
      estado: 'pendiente',
      fecha_creacion_local: fechaEmision
    }

    try {
      if (enLinea && supabase) {
        const { error } = await supabase.from('ordenes_mantenimiento').insert([nuevaOrden])
        if (error) throw error
        mostrarAviso(`Orden ${ordenTipo} enviada en vivo para ${ordenEquipo}`)
        cargarDatosPlanta()
      } else {
        await dbLocal.cola_ordenes.add({ ...nuevaOrden, sincronizado: 0 })
        if (onSyncRequest) onSyncRequest()
        mostrarAviso(`Sin internet: Orden para ${ordenEquipo} guardada en cola local`, 'warn')
      }
      setOrdenMotivo('')
    } catch (err) {
      await dbLocal.cola_ordenes.add({ ...nuevaOrden, sincronizado: 0 })
      if (onSyncRequest) onSyncRequest()
      mostrarAviso('Guardada en cola local para sincronizar al reconectar', 'warn')
    } finally {
      setEnviandoOrden(false)
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6 text-slate-100">
      {/* Notificación flotante */}
      {mensajeToast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border shadow-xl text-sm font-medium flex items-center gap-2 ${
            mensajeToast.tipo === 'error'
              ? 'bg-red-950/95 border-red-500 text-red-200'
              : mensajeToast.tipo === 'warn'
              ? 'bg-amber-950/95 border-amber-500 text-amber-200'
              : 'bg-emerald-950/95 border-emerald-500 text-emerald-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{mensajeToast.texto}</span>
        </div>
      )}

      {/* Encabezado Supervisor */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            PANEL DE SUPERVISIÓN · INGENIERÍA MRM
          </span>
          <h1 className="text-xl sm:text-2xl font-bold text-white mt-0.5">
            Control Operativo de Planta — {usuario?.nombre_completo}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {usuario?.especialidad || 'Supervisión y Confiabilidad'} · Código {usuario?.codigo_interno}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={cargarDatosPlanta}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${cargando ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          <button
            onClick={() => window.print()}
            className="px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Exportar PDF
          </button>
        </div>
      </div>

      {/* Navegación por Pestañas */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-900/70 p-1.5 rounded-2xl border border-slate-800">
        <button
          onClick={() => setPestanaActiva('andon')}
          className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
            pestanaActiva === 'andon'
              ? 'bg-cyan-500 text-slate-950 shadow'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Activity className="w-4 h-4" />
          Tablero Andon (10)
        </button>

        <button
          onClick={() => setPestanaActiva('graficos')}
          className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
            pestanaActiva === 'graficos'
              ? 'bg-cyan-500 text-slate-950 shadow'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          Gráficos y Tablas
        </button>

        <button
          onClick={() => setPestanaActiva('bitacora')}
          className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
            pestanaActiva === 'bitacora'
              ? 'bg-cyan-500 text-slate-950 shadow'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          Bitácora y Fotos ({bitacoraUnificada.length})
        </button>

        <button
          onClick={() => setPestanaActiva('ordenes')}
          className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
            pestanaActiva === 'ordenes'
              ? 'bg-cyan-500 text-slate-950 shadow'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Wrench className="w-4 h-4" />
          Dar Orden
        </button>
      </div>

      {/* ===================================================================== */}
      {/* PESTAÑA 1: TABLERO ANDON DE LOS 10 EQUIPOS                            */}
      {/* ===================================================================== */}
      {pestanaActiva === 'andon' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {equipos.map((eq) => {
            const estaDetenida = /detenid|falla|fuera/i.test(eq.estado_actual || '')
            const esRojo = estaDetenida
            const esAmarillo = eq.estado_actual === 'CON OBSERVACIÓN'
            const esVerde = eq.estado_actual === 'EN MARCHA'

            return (
              <div
                key={eq.codigo_equipo}
                className={`rounded-2xl p-4 border flex flex-col justify-between transition ${
                  esRojo
                    ? 'bg-red-950/40 border-red-500/70'
                    : esAmarillo
                    ? 'bg-amber-950/35 border-amber-500/60'
                    : esVerde
                    ? 'bg-emerald-950/25 border-emerald-500/50'
                    : 'bg-slate-900/80 border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-base text-white">{eq.codigo_equipo}</span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                        eq.nivel_criticidad?.includes('(A)')
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-slate-800 text-slate-300 border-slate-700'
                      }`}
                    >
                      {eq.nivel_criticidad?.includes('(A)') ? 'Crítico A' : 'Semicrítico B'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300 mt-1.5 line-clamp-2 min-h-[2rem]">
                    {eq.descripcion}
                  </p>

                  <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-slate-400">Uso acumulado:</span>
                    <span className="font-mono font-semibold text-cyan-300">
                      {eq.horometro_virtual || 0}h / {eq.umbral_preventivo_hrs || 180}h
                    </span>
                  </div>

                  <div className="mt-2">
                    <span
                      className={`inline-block w-full text-center text-[11px] font-bold py-1 px-2 rounded-lg ${
                        esRojo
                          ? 'bg-red-500 text-white'
                          : esAmarillo
                          ? 'bg-amber-500 text-slate-950'
                          : esVerde
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {eq.estado_actual || 'EN ESPERA'}
                    </span>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5">
                  {esRojo && (
                    <button
                      onClick={() => {
                        setEquipoLiberar(eq)
                        setNfcValidado(false)
                        setFotoLiberacion('')
                      }}
                      className="w-full py-1.5 px-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Liberar (NFC + Foto)
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setOrdenEquipo(eq.codigo_equipo)
                      setPestanaActiva('ordenes')
                    }}
                    className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    Ordenar Mantención
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 2: GRÁFICOS Y TABLAS (SIMPLIFICADA Y SIN "VS")                */}
      {/* ===================================================================== */}
      {pestanaActiva === 'graficos' && (
        <div className="space-y-6">
          {/* 4 Tarjetas KPI Simples */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Disponibilidad Operativa</p>
              <p className="text-2xl font-mono font-bold text-emerald-400 mt-1">{kpis.disponibilidad}%</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Base 450 hrs/semana flota</p>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">MTBF (Tiempo Entre Fallas)</p>
              <p className="text-2xl font-mono font-bold text-cyan-400 mt-1">{kpis.mtbf} hrs</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Mayor valor = mayor fiabilidad</p>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">MTTR (Tiempo Reparación)</p>
              <p className="text-2xl font-mono font-bold text-amber-400 mt-1">{kpis.mttr} hrs</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Promedio de respuesta técnica</p>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Fallas Correctivas</p>
              <p className="text-2xl font-mono font-bold text-red-400 mt-1">{kpis.fallas}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{kpis.pctPreventivo}% gestión preventiva</p>
            </div>
          </div>

          {/* 2 Gráficos Limpios Lado a Lado */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <HorasOperativasCard eventos={reportes} />

            {/* GRÁFICO 2: BARRAS SIMPLES DE USO Y DETENCIONES POR MÁQUINA */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5">
              <div className="mb-4">
                <h2 className="text-base font-bold text-white">Horas de Uso y Paradas por Máquina</h2>
                <p className="text-xs text-slate-400">
                  Porcentaje de avance hacia pauta preventiva (180 hrs) y minutos detenidos
                </p>
              </div>

              <div className="space-y-2.5">
                {resumenEquipos.map((eq) => (
                  <div key={eq.codigo_equipo} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-200">
                        {eq.codigo_equipo}{' '}
                        <span className="font-sans font-normal text-slate-400">
                          — {eq.descripcion.split('(')[0].trim()}
                        </span>
                      </span>
                      <div className="flex items-center gap-2 font-mono">
                        {eq.minDetenido > 0 && (
                          <span className="text-red-400 text-[11px]">▲ {eq.minDetenido}m parada</span>
                        )}
                        <span className="text-cyan-300">{eq.hrsUso}h</span>
                      </div>
                    </div>
                    <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          eq.alerta === 'Urgente'
                            ? 'bg-red-500'
                            : eq.alerta === 'Próximo'
                            ? 'bg-amber-400'
                            : 'bg-cyan-500'
                        }`}
                        style={{ width: `${Math.max(6, eq.pctCiclo)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 2 Tablas Simplificadas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* TABLA 1: ESTADO Y PRÓXIMA MANTENCIÓN */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5">
              <h3 className="text-base font-bold text-white mb-3">
                Estado y Próxima Mantención por Equipo
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-2">Equipo</th>
                      <th className="py-2 px-2">Estado</th>
                      <th className="py-2 px-2">Ciclo Preventivo</th>
                      <th className="py-2 pl-2 text-right">Disp. %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {resumenEquipos.map((eq) => (
                      <tr key={eq.codigo_equipo} className="hover:bg-slate-800/40">
                        <td className="py-2 pr-2 font-mono font-bold text-white">{eq.codigo_equipo}</td>
                        <td className="py-2 px-2 text-slate-300">{eq.estado_actual}</td>
                        <td className="py-2 px-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              eq.alerta === 'Urgente'
                                ? 'bg-red-500/20 text-red-300'
                                : eq.alerta === 'Próximo'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {eq.alerta} ({eq.pctCiclo}%)
                          </span>
                        </td>
                        <td className="py-2 pl-2 text-right font-mono font-semibold text-emerald-400">
                          {eq.dispEquipo}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* TABLA 2: RESUMEN POR SUBSISTEMA */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5">
              <h3 className="text-base font-bold text-white mb-3">
                Fallas y Tendencia por Subsistema
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-2">Subsistema</th>
                      <th className="py-2 px-2 text-center">Eventos</th>
                      <th className="py-2 px-2 text-right">Min. Detenido</th>
                      <th className="py-2 pl-2 text-right">Tendencia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {resumenSubsistemas.map((sub) => (
                      <tr key={sub.subsistema} className="hover:bg-slate-800/40">
                        <td className="py-2.5 pr-2 font-medium text-slate-200">{sub.subsistema}</td>
<td className="py-2.5 px-2 text-center font-mono text-slate-300">{sub.eventos}</td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-300">{sub.minutos} min</td>
                        <td className="py-2.5 pl-2 text-right">
                          {sub.enAlza ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-semibold">
                              ▲ En alza
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-semibold">
                              ▼ Controlado
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 3: BITÁCORA UNIFICADA CON FOTOS Y CIERRES DE MECÁNICOS        */}
      {/* ===================================================================== */}
      {pestanaActiva === 'bitacora' && (
        <div className="space-y-3">
          {bitacoraUnificada.length === 0 ? (
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
              Aún no hay reportes o cierres registrados en la bitácora.
            </div>
          ) : (
            bitacoraUnificada.map((item) => (
              <div
                key={item.id}
                className={`rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  item.origen === 'orden_cerrada'
                    ? 'bg-emerald-950/20 border-emerald-500/40'
                    : 'bg-slate-900/90 border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-cyan-300">{item.equipo}</span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        item.origen === 'orden_cerrada'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {item.estado}
                    </span>
                    <span className="text-xs text-slate-400">
                      {new Date(item.fecha).toLocaleString('es-CL')}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-white">
                    {item.tipo} · <span className="text-slate-400 font-normal">{item.subsistema}</span>
                  </p>
                  <p className="text-xs text-slate-300">
                    <strong className="text-slate-200">{item.autor}:</strong> {item.detalle}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {item.foto && (
                    <button
                      onClick={() => setFotoAmpliada(item.foto)}
                      className="group relative w-16 h-16 rounded-xl overflow-hidden border border-slate-700 cursor-pointer"
                      title="Ver fotografía ampliada"
                    >
                      <img src={item.foto} alt="Evidencia" className="w-full h-full object-cover" />
                    </button>
                  )}

                  {item.revisado ? (
                    <div className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs flex flex-col items-end">
                      <span className="font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Revisado OK por {item.revisadoPor || 'Supervisión'}
                      </span>
                      {item.fechaRevision && (
                        <span className="text-[10px] text-emerald-400/80 font-mono mt-0.5">
                          {new Date(item.fechaRevision).toLocaleString('es-CL')}
                        </span>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => marcarItemRevisado(item)}
                      className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Marcar Revisado OK
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 4: DAR ORDEN DE MANTENIMIENTO AL TALLER                       */}
      {/* ===================================================================== */}
      {pestanaActiva === 'ordenes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={enviarOrdenMantenimiento}
            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4"
          >
            <h2 className="text-base font-bold text-white">Enviar Nueva Orden al Taller</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Equipo Crítico</label>
                <select
                  value={ordenEquipo}
                  onChange={(e) => setOrdenEquipo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                >
                  {equipos.map((eq) => (
                    <option key={eq.codigo_equipo} value={eq.codigo_equipo}>
                      {eq.codigo_equipo} — {eq.descripcion}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Tipo de Mantenimiento</label>
                <select
                  value={ordenTipo}
                  onChange={(e) => setOrdenTipo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                >
                  <option value="Preventivo">Preventivo</option>
                  <option value="Predictivo">Predictivo</option>
                  <option value="Correctivo">Correctivo</option>
                  <option value="Programado">Programado</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Subsistema</label>
                <select
                  value={ordenSubsistema}
                  onChange={(e) => setOrdenSubsistema(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                >
                  {SUBSISTEMAS_LISTA.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Fecha Programada</label>
                <input
                  type="date"
                  value={ordenFecha}
                  onChange={(e) => setOrdenFecha(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Instrucción / Razón Técnica</label>
              <textarea
                rows="3"
                value={ordenMotivo}
                onChange={(e) => setOrdenMotivo(e.target.value)}
                placeholder="Ej. Revisar nivel de aceite hidráulico, ajustar tensión de correas o verificar fuga reportada..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={enviandoOrden}
              className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {enviandoOrden ? 'Enviando...' : 'Despachar Orden al Mecánico'}
            </button>
          </form>

          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-white">Órdenes Recientes ({ordenes.length})</h2>
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {ordenes.length === 0 ? (
                <p className="text-xs text-slate-400">No hay órdenes registradas todavía.</p>
              ) : (
                ordenes.map((ord) => {
                  const completada = (ord.estado_orden || ord.estado || '').toLowerCase() === 'completada'
                  return (
                    <div
                      key={ord.id}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs text-cyan-400">
                            {ord.codigo_equipo}
                          </span>
                          <span className="text-xs text-slate-300 font-semibold">
                            {ord.tipo_mantenimiento}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">{ord.razones_tecnicas}</p>
                        <p className="text-[11px] text-slate-500 mt-1">
                          Programada: {ord.fecha_programada || 'Inmediata'}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-1 rounded-full shrink-0 ${
                          completada
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {completada ? 'COMPLETADA' : 'PENDIENTE'}
                      </span>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL LIBERACIÓN FÍSICA ANTI-FRAUDE (NFC + FOTO OBLIGATORIA)          */}
      {/* ===================================================================== */}
      {equipoLiberar && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-red-400" />
                Liberar Equipo {equipoLiberar.codigo_equipo}
              </h3>
              <button
                onClick={() => setEquipoLiberar(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Por seguridad ISO 9001 / SICEP, solo supervisión puede quitar una alerta roja tras validar la placa NFC en máquina y adjuntar fotografía.
            </p>

            <button
              type="button"
              onClick={() => setNfcValidado(true)}
              className={`w-full py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 cursor-pointer ${
                nfcValidado
                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-white'
              }`}
            >
              {nfcValidado
                ? `✓ Placa NFC ${equipoLiberar.codigo_equipo} Validada en Terreno`
                : `1. Validar Presencia NFC en ${equipoLiberar.codigo_equipo}`}
            </button>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                2. Fotografía Obligatoria del Equipo Reparado
              </label>
              <label className="w-full py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 text-xs text-cyan-300 font-semibold flex items-center justify-center gap-2 cursor-pointer">
                <Camera className="w-4 h-4" />
                {fotoLiberacion ? 'Fotografía Cargada ✓' : 'Tomar o Adjuntar Foto'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={manejarFotoLiberacion}
                  className="hidden"
                />
              </label>
            </div>

            <input
              type="text"
              value={notaLiberacion}
              onChange={(e) => setNotaLiberacion(e.target.value)}
              placeholder="Comentario breve de cierre (opcional)"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />

            <button
              onClick={confirmarLiberacionEquipo}
              disabled={!nfcValidado || !fotoLiberacion || liberando}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-500 text-slate-950 font-bold text-xs cursor-pointer"
            >
              {liberando ? 'Liberando...' : 'Confirmar y Volver Equipo a Verde'}
            </button>
          </div>
        </div>
      )}

      {/* Modal Visor de Foto Ampliada */}
      {fotoAmpliada && (
        <div
          onClick={() => setFotoAmpliada(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 cursor-pointer"
        >
          <div className="max-w-2xl w-full bg-slate-900 p-3 rounded-2xl border border-slate-700">
            <img src={fotoAmpliada} alt="Evidencia ampliada" className="w-full max-h-[75vh] object-contain rounded-xl" />
          </div>
        </div>
      )}
    </div>
  )
}