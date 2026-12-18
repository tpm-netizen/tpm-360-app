import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Wifi,
  Lock,
  KeyRound,
  ShieldCheck,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  XOctagon,
  Camera,
  Send,
  ArrowLeft,
  ClipboardList,
  Clock,
  RefreshCw,
  Calendar,
  X,
  UserCheck,
  Loader2,
  Ban
} from 'lucide-react'
import { supabase, configValida } from '../lib/supabase'
import { dbLocal } from '../lib/dbOffline'
import { comprimirImagen } from '../lib/imageUtils'

const TIPOS_REGISTRO = [
  'Checklist Diario',
  'Lubricación',
  'Preventivo',
  'Correctivo (Falla)'
]

const SUBSISTEMAS = [
  'Sin Anomalías (Equipo OK)',
  'Mecánico / Husillo / Guías',
  'Hidráulico / Lubricación / Taladrina',
  'Eléctrico / Control CNC',
  'Neumático',
  'Sistema de Izaje (Cable/Gancho)',
  'Limpieza / Viruta'
]

function extraerCodigoEquipo(textoBruto) {
  if (!textoBruto) return ''
  const limpio = String(textoBruto).replace(/[\r\n\t\u200B-\u200D\uFEFF]/g, '').trim()
  if (!limpio) return ''

  // Intentar extraer desde una URL completa (ej. https://.../check/CM-01 o ?equipo=CM-01)
  try {
    if (/^https?:\/\//i.test(limpio)) {
      const url = new URL(limpio)
      const porParam = url.searchParams.get('equipo') || url.searchParams.get('codigo')
      if (porParam) return porParam.trim().toUpperCase()
      const segmentos = url.pathname.split('/').filter(Boolean)
      if (segmentos.length > 0) return segmentos[segmentos.length - 1].trim().toUpperCase()
    }
  } catch {
    // Continuar con extracción simple si no es URL válida
  }

  // Fallback si viene como query o ruta parcial (ej. "?equipo=CNC-01" o "/CM-01")
  const matchQuery = limpio.match(/[?&](?:equipo|codigo)=([^&#\s]+)/i)
  if (matchQuery?.[1]) {
    return matchQuery[1].trim().toUpperCase()
  }
  if (limpio.includes('/')) {
    const partes = limpio.split('/').filter(Boolean)
    if (partes.length > 0) return partes[partes.length - 1].trim().toUpperCase()
  }

  return limpio.toUpperCase()
}

function decodificarRegistroNDEF(record) {
  try {
    if (!record || !record.data) return ''
    if (record.recordType === 'text') {
      const decoder = new TextDecoder(record.encoding || 'utf-8')
      return decoder.decode(record.data)
    }
    if (record.recordType === 'url' || record.recordType === 'absolute-url') {
      const decoder = new TextDecoder('utf-8')
      return decoder.decode(record.data)
    }
    const decoder = new TextDecoder('utf-8')
    return decoder.decode(record.data)
  } catch {
    return ''
  }
}

function esOrdenPendiente(orden) {
  const est = String(orden?.estado_orden || orden?.estado || 'pendiente')
    .trim()
    .toLowerCase()
  return est !== 'completada'
}

export default function VistaMecanico({ usuario, enLinea, onSyncRequest }) {
  const soportaNFC = typeof window !== 'undefined' && 'NDEFReader' in window

  const [tab, setTab] = useState('escaner')
  const [equipos, setEquipos] = useState([])
  const [plantillas, setPlantillas] = useState([])
  const [usuarios, setUsuarios] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [cargandoCatalogos, setCargandoCatalogos] = useState(true)
  const [cargandoOrdenes, setCargandoOrdenes] = useState(false)

  // Estado del lector Web NFC (permanece siempre activo dentro del perfil)
  const [escaneandoNFC, setEscaneandoNFC] = useState(false)
  const [mensajeNFC, setMensajeNFC] = useState('')
  const [errorNFC, setErrorNFC] = useState('')
  const [ultimoTextoLeido, setUltimoTextoLeido] = useState('')
  const [mostrarControlNFC, setMostrarControlNFC] = useState(false)
  const nfcAbortRef = useRef(null)
  const equiposRef = useRef([])
  const equipoActivoRef = useRef(null)

  // Estado del Ingreso Manual de Emergencia (bloqueado por PIN de supervisor)
  const [mostrarModalManual, setMostrarModalManual] = useState(false)
  const [pinSupervisor, setPinSupervisor] = useState('')
  const [errorPinSupervisor, setErrorPinSupervisor] = useState('')
  const [manualDesbloqueado, setManualDesbloqueado] = useState(false)
  const [supervisorAutorizador, setSupervisorAutorizador] = useState(null)
  const [codigoManualSeleccionado, setCodigoManualSeleccionado] = useState('')

  // Estado del checklist / reporte activo
  const [equipoActivo, setEquipoActivo] = useState(null)
  const [modoIngreso, setModoIngreso] = useState('NFC')
  const [supervisorDelReporte, setSupervisorDelReporte] = useState(null)
  const [tipoRegistro, setTipoRegistro] = useState('Checklist Diario')
  const [subsistema, setSubsistema] = useState('Sin Anomalías (Equipo OK)')
  const [respuestas, setRespuestas] = useState({})
  const [horasTurno, setHorasTurno] = useState('9')
  const [tiempoParadaMin, setTiempoParadaMin] = useState('0')
  const [tiempoReparacionMin, setTiempoReparacionMin] = useState('0')
  const [observaciones, setObservaciones] = useState('')
  const [fotoBase64, setFotoBase64] = useState(null)
  const [comprimiendoFoto, setComprimiendoFoto] = useState(false)
  const [enviandoReporte, setEnviandoReporte] = useState(false)
  const [alertaExito, setAlertaExito] = useState('')
  const [alertaError, setAlertaError] = useState('')

  // Estado del modal de cierre de orden
  const [ordenActiva, setOrdenActiva] = useState(null)
  const [comentarioCierre, setComentarioCierre] = useState('')
  const [fotoCierre, setFotoCierre] = useState(null)
  const [comprimiendoFotoCierre, setComprimiendoFotoCierre] = useState(false)
  const [cerrandoOrden, setCerrandoOrden] = useState(false)
  const [errorCierre, setErrorCierre] = useState('')

  useEffect(() => {
    equiposRef.current = equipos
  }, [equipos])

  useEffect(() => {
    equipoActivoRef.current = equipoActivo
  }, [equipoActivo])

  const detenerEscaneoNFC = useCallback(() => {
    if (nfcAbortRef.current) {
      try {
        nfcAbortRef.current.abort()
      } catch {
        // Ignorar si ya fue abortado
      }
      nfcAbortRef.current = null
    }
    setEscaneandoNFC(false)
  }, [])

  const bloquearAccesoManual = useCallback(() => {
    setMostrarModalManual(false)
    setPinSupervisor('')
    setErrorPinSupervisor('')
    setManualDesbloqueado(false)
    setSupervisorAutorizador(null)
    setCodigoManualSeleccionado('')
  }, [])

  const cargarCatalogos = useCallback(async () => {
    setCargandoCatalogos(true)
    try {
      // Siempre leer primero caché local para respuesta instantánea offline
      const [eqLocal, plLocal, usLocal] = await Promise.all([
        dbLocal.equipos.toArray(),
        dbLocal.plantillas_checklist.toArray(),
        dbLocal.usuarios.toArray()
      ])
      if (eqLocal.length) setEquipos(eqLocal)
      if (plLocal.length) setPlantillas(plLocal)
      if (usLocal.length) setUsuarios(usLocal)

      if (navigator.onLine && configValida && supabase) {
        const [resEq, resPl, resUs] = await Promise.all([
          supabase.from('equipos').select('*').order('codigo_equipo'),
          supabase.from('plantillas_checklist').select('*').order('orden'),
          supabase.from('usuarios').select('*')
        ])

        if (resEq.data?.length) {
          setEquipos(resEq.data)
          await dbLocal.equipos.clear()
          await dbLocal.equipos.bulkPut(resEq.data)
        }
        if (resPl.data?.length) {
          setPlantillas(resPl.data)
          await dbLocal.plantillas_checklist.clear()
          await dbLocal.plantillas_checklist.bulkPut(resPl.data)
        }
        if (resUs.data?.length) {
          setUsuarios(resUs.data)
          await dbLocal.usuarios.clear()
          await dbLocal.usuarios.bulkPut(resUs.data)
        }
      }
    } catch (err) {
      console.error('Error cargando catálogos en VistaMecanico:', err)
    } finally {
      setCargandoCatalogos(false)
    }
  }, [])

  const cargarOrdenes = useCallback(async () => {
    setCargandoOrdenes(true)
    try {
      if (navigator.onLine && configValida && supabase) {
        const { data, error } = await supabase
          .from('ordenes_mantenimiento')
          .select('*')
          .order('created_at', { ascending: false })

        if (!error && Array.isArray(data)) {
          const pendientes = data.filter(esOrdenPendiente)
          // Priorizar correctivas arriba y luego por fecha
          pendientes.sort((a, b) => {
            const aCorr = String(a.tipo_mantenimiento || a.tipo || '').toLowerCase().includes('correctiv')
            const bCorr = String(b.tipo_mantenimiento || b.tipo || '').toLowerCase().includes('correctiv')
            if (aCorr && !bCorr) return -1
            if (!aCorr && bCorr) return 1
            return 0
          })
          setOrdenes(pendientes)
          await dbLocal.ordenes_recibidas.clear()
          if (pendientes.length) await dbLocal.ordenes_recibidas.bulkPut(pendientes)
          return
        }
      }

      const ordLocal = await dbLocal.ordenes_recibidas.toArray()
      setOrdenes(ordLocal.filter(esOrdenPendiente))
    } catch (err) {
      console.error('Error cargando órdenes:', err)
      const ordLocal = await dbLocal.ordenes_recibidas.toArray()
      setOrdenes(ordLocal.filter(esOrdenPendiente))
    } finally {
      setCargandoOrdenes(false)
    }
  }, [])

  useEffect(() => {
    cargarCatalogos()
    cargarOrdenes()
  }, [cargarCatalogos, cargarOrdenes])

  useEffect(() => {
    if (enLinea) {
      cargarCatalogos()
      cargarOrdenes()
    }
  }, [enLinea, cargarCatalogos, cargarOrdenes])

  const abrirEquipo = useCallback((equipo, modo, autorizador = null) => {
    // No se llama detenerEscaneoNFC() para mantener el control exclusivo del lector en Edge
    equipoActivoRef.current = equipo
    setMostrarControlNFC(false)
    setAlertaExito('')
    setAlertaError('')
    setErrorNFC('')
    setUltimoTextoLeido('')

    const yaDetenida = equipo.estado_actual === 'DETENIDA POR FALLA'
    setEquipoActivo(equipo)
    setModoIngreso(modo)
    setSupervisorDelReporte(modo === 'MANUAL_SUPERVISOR' ? autorizador : null)
    setTipoRegistro('Checklist Diario')
    setSubsistema('Sin Anomalías (Equipo OK)')
    setRespuestas({})
    setHorasTurno(yaDetenida ? '0' : String(equipo.horas_turno_base ?? 9))
    setTiempoParadaMin('0')
    setTiempoReparacionMin('0')
    setObservaciones('')
    setFotoBase64(null)

    // Si venía desde autorización manual, cerrar el modal pero conservar bloqueo al salir/enviar
    setMostrarModalManual(false)
    setPinSupervisor('')
    setErrorPinSupervisor('')
    setManualDesbloqueado(false)
    setSupervisorAutorizador(null)
    setCodigoManualSeleccionado('')
  }, [])

  const cerrarChecklist = () => {
    equipoActivoRef.current = null
    setEquipoActivo(null)
    setSupervisorDelReporte(null)
    setRespuestas({})
    setFotoBase64(null)
    setObservaciones('')
    setAlertaError('')
    setMostrarControlNFC(false)
    bloquearAccesoManual()
  }

  // Iniciar lectura Web NFC real (se mantiene activa en todo momento dentro de VistaMecanico)
  const iniciarEscaneoNFC = useCallback(
    async ({ limpiarExito = false } = {}) => {
      setErrorNFC('')
      setUltimoTextoLeido('')
      if (limpiarExito) setAlertaExito('')

      if (!soportaNFC) {
        setErrorNFC(
          'Este navegador o dispositivo no soporta Web NFC. Usa un teléfono Android con Microsoft Edge o Google Chrome.'
        )
        return
      }

      detenerEscaneoNFC()

      const controller = new AbortController()
      nfcAbortRef.current = controller

      try {
        const ndef = new window.NDEFReader()
        await ndef.scan({ signal: controller.signal })

        if (controller.signal.aborted || nfcAbortRef.current !== controller) return

        setEscaneandoNFC(true)
        setMensajeNFC('Lector activo · acerca la placa NFC (1–2 cm).')

        ndef.onreadingerror = () => {
          if (nfcAbortRef.current !== controller) return
          setErrorNFC('No se pudo leer la etiqueta NFC. Intenta acercar el teléfono nuevamente.')
        }

        ndef.onreading = async (event) => {
          if (nfcAbortRef.current !== controller) return

          let textoLeido = ''
          const records = event?.message?.records || []

          for (const rec of records) {
            const decodificado = decodificarRegistroNDEF(rec)
            if (decodificado && decodificado.trim()) {
              textoLeido = decodificado
              break
            }
          }

          let listaEquipos = equiposRef.current
          if (!listaEquipos.length) {
            try {
              const locales = await dbLocal.equipos.toArray()
              if (locales.length) {
                listaEquipos = locales
                equiposRef.current = locales
              }
            } catch {
              // Continuar con lista vacía si falla la lectura local
            }
          }

          if (nfcAbortRef.current !== controller) return

          const codigoExtraido = extraerCodigoEquipo(textoLeido)
          const encontrado = listaEquipos.find(
            (eq) => String(eq.codigo_equipo || '').trim().toUpperCase() === codigoExtraido
          )

          if (encontrado) {
            // Si ya está abierta la misma máquina, evitar reiniciar el checklist mientras sigue apoyado
            const actual = String(equipoActivoRef.current?.codigo_equipo || '')
              .trim()
              .toUpperCase()
            if (actual === codigoExtraido) return

            abrirEquipo(encontrado, 'NFC', null)
          } else {
            setUltimoTextoLeido(textoLeido || '(Etiqueta vacía o sin registro de texto)')
            setErrorNFC(
              `Etiqueta leída, pero el código "${codigoExtraido || 'vacío'}" no coincide con ningún equipo registrado.`
            )
          }
        }
      } catch (err) {
        if (nfcAbortRef.current === controller) {
          setEscaneandoNFC(false)
          nfcAbortRef.current = null
        }
        if (err?.name === 'AbortError') return
        if (err?.name === 'NotAllowedError') {
          setErrorNFC(
            'El navegador requiere permiso o un toque inicial para activar el NFC. Verifica que el NFC esté encendido.'
          )
        } else {
          setErrorNFC(`No se pudo iniciar el lector NFC: ${err?.message || 'Error desconocido'}`)
        }
      }
    },
    [soportaNFC, detenerEscaneoNFC, abrirEquipo]
  )

  // Mantener Web NFC encendido continuamente mientras el mecánico está en este perfil
  // Solo se detiene al salir de VistaMecanico (por ejemplo al cerrar sesión)
  useEffect(() => {
    if (soportaNFC) {
      iniciarEscaneoNFC()
    }
    return () => {
      detenerEscaneoNFC()
    }
  }, [soportaNFC, iniciarEscaneoNFC, detenerEscaneoNFC])

  // Manejo del teclado numérico para PIN de Supervisor (Ingreso Manual de Emergencia)
  const presionarDigitoSupervisor = async (digito) => {
    if (pinSupervisor.length >= 4) return
    const nuevoPin = pinSupervisor + digito
    setPinSupervisor(nuevoPin)
    setErrorPinSupervisor('')

    if (nuevoPin.length === 4) {
      let listaUsuarios = usuarios
      if (!listaUsuarios.length) {
        listaUsuarios = await dbLocal.usuarios.toArray()
        setUsuarios(listaUsuarios)
      }

      const supervisores = listaUsuarios.filter(
        (u) =>
          String(u.rol || '').trim().toLowerCase() === 'supervisor' &&
          u.activo !== false
      )

      const autorizado = supervisores.find(
        (u) => String(u.pin ?? '').trim() === nuevoPin
      )

      if (autorizado) {
        setSupervisorAutorizador(autorizado)
        setManualDesbloqueado(true)
        setPinSupervisor('')
        setErrorPinSupervisor('')
      } else {
        setErrorPinSupervisor('PIN inválido o sin permisos de supervisor.')
        setTimeout(() => setPinSupervisor(''), 600)
      }
    }
  }

  const confirmarEquipoManual = () => {
    const eq = equipos.find((item) => item.codigo_equipo === codigoManualSeleccionado)
    if (!eq || !supervisorAutorizador) return
    abrirEquipo(eq, 'MANUAL_SUPERVISOR', supervisorAutorizador)
  }

  // Checklist de la familia del equipo activo
  const puntosChecklist = equipoActivo
    ? plantillas
        .filter((p) => p.familia === equipoActivo.familia)
        .sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0))
    : []

  const marcarPunto = (nombrePunto, valor) => {
    setRespuestas((prev) => ({ ...prev, [nombrePunto]: valor }))
    if (valor === 'FALLA' && subsistema === 'Sin Anomalías (Equipo OK)') {
      setSubsistema('Mecánico / Husillo / Guías')
    }
  }

  const marcarTodosOk = () => {
    const todasOk = {}
    puntosChecklist.forEach((p) => {
      todasOk[p.punto_inspeccion] = 'OK'
    })
    setRespuestas(todasOk)
  }

  const manejarFotoReporte = async (e) => {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    setComprimiendoFoto(true)
    try {
      const base64 = await comprimirImagen(archivo)
      setFotoBase64(base64)
    } catch {
      setAlertaError('No se pudo procesar la fotografía. Intenta tomarla nuevamente.')
    } finally {
      setComprimiendoFoto(false)
    }
  }

  const manejarFotoCierre = async (e) => {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    setComprimiendoFotoCierre(true)
    try {
      const base64 = await comprimirImagen(archivo)
      setFotoCierre(base64)
    } catch {
      setErrorCierre('No se pudo procesar la fotografía de cierre.')
    } finally {
      setComprimiendoFotoCierre(false)
    }
  }

  const subirFotoAlBucket = async (base64Data, prefijo) => {
    if (!base64Data || !base64Data.startsWith('data:image')) return null
    try {
      const resBlob = await fetch(base64Data)
      const blob = await resBlob.blob()
      const nombreArchivo = `${prefijo}_${Date.now()}.jpg`

      const { error: errUpload } = await supabase.storage
        .from('evidencias-tpm')
        .upload(nombreArchivo, blob, { contentType: 'image/jpeg', upsert: true })

      if (!errUpload) {
        const { data: pubData } = supabase.storage
          .from('evidencias-tpm')
          .getPublicUrl(nombreArchivo)
        if (pubData?.publicUrl) return pubData.publicUrl
      }
    } catch (e) {
      console.warn('Usando respaldo local de imagen:', e)
    }
    return base64Data
  }

  const enviarReporte = async (e) => {
    e.preventDefault()
    if (!equipoActivo || enviandoReporte) return

    setAlertaError('')

    // Validar que se hayan evaluado los puntos del checklist de la familia
    const sinResponder = puntosChecklist.filter((p) => !respuestas[p.punto_inspeccion])
    if (sinResponder.length > 0) {
      setAlertaError(
        `Falta marcar ${sinResponder.length} punto(s) del checklist antes de enviar el reporte.`
      )
      return
    }

    setEnviandoReporte(true)
    try {
      const valoresChecklist = Object.values(respuestas)
      const yaEstabaDetenida = equipoActivo.estado_actual === 'DETENIDA POR FALLA'
      const hayFalla =
        yaEstabaDetenida ||
        valoresChecklist.includes('FALLA') ||
        tipoRegistro === 'Correctivo (Falla)'
      const hayObs = valoresChecklist.includes('OBS')

      let estadoResultante = '100% Operativo'
      let nuevoEstadoEquipo = 'EN MARCHA'

      if (hayFalla) {
        estadoResultante = 'Detenido / Fuera de Servicio'
        nuevoEstadoEquipo = 'DETENIDA POR FALLA'
      } else if (hayObs) {
        estadoResultante = 'Operativo con Observación'
        nuevoEstadoEquipo = 'EN MARCHA'
      }

      const horasSumadas = hayFalla ? 0 : Math.max(0, Number(horasTurno) || 0)
      const nuevasHorasEquipo = (Number(equipoActivo.horometro_virtual) || 0) + horasSumadas
      const ahoraIso = new Date().toISOString()

      const textoObsBase = observaciones.trim()
      const obsFinal =
        modoIngreso === 'MANUAL_SUPERVISOR' && supervisorDelReporte
          ? `[Autorizado manual: ${supervisorDelReporte.nombre_completo} (${supervisorDelReporte.codigo_interno})] ${textoObsBase}`.trim()
          : textoObsBase

      const basePayload = {
        codigo_equipo: equipoActivo.codigo_equipo,
        usuario_nombre: usuario?.nombre_completo || 'Mecánico',
        usuario_codigo: usuario?.codigo_interno || 'MEC',
        tipo_registro: tipoRegistro,
        modo_ingreso: modoIngreso,
        subsistema_afectado: subsistema,
        respuestas_checklist: respuestas,
        estado_resultante: estadoResultante,
        horas_maquina_sumadas: horasSumadas,
        tiempo_parada_min: Number(tiempoParadaMin) || 0,
        tiempo_reparacion_min: Number(tiempoReparacionMin) || 0,
        observaciones: obsFinal,
        foto_url: null,
        fecha_creacion_local: ahoraIso
      }

      const guardarEnColaLocal = async () => {
        await dbLocal.cola_reportes.add({
          ...basePayload,
          foto_base64: fotoBase64,
          nuevo_estado_equipo: nuevoEstadoEquipo,
          nuevas_horas_equipo: nuevasHorasEquipo,
          sincronizado: 0
        })

        // Actualizar equipo en memoria e IndexedDB local
        const eqActualizado = {
          ...equipoActivo,
          estado_actual: nuevoEstadoEquipo,
          horometro_virtual: nuevasHorasEquipo
        }
        await dbLocal.equipos.put(eqActualizado)
        setEquipos((prev) =>
          prev.map((item) =>
            item.codigo_equipo === eqActualizado.codigo_equipo ? eqActualizado : item
          )
        )
      }

      if (navigator.onLine && configValida && supabase) {
        try {
          let fotoUrlFinal = null
          if (fotoBase64) {
            fotoUrlFinal = await subirFotoAlBucket(fotoBase64, equipoActivo.codigo_equipo)
          }

          const { error: errInsert } = await supabase
            .from('reportes_intervenciones')
            .insert([{ ...basePayload, foto_url: fotoUrlFinal }])

          if (errInsert) {
            throw new Error(errInsert.message)
          }

          await supabase
            .from('equipos')
            .update({
              estado_actual: nuevoEstadoEquipo,
              horometro_virtual: nuevasHorasEquipo
            })
            .eq('codigo_equipo', equipoActivo.codigo_equipo)

          const eqActualizado = {
            ...equipoActivo,
            estado_actual: nuevoEstadoEquipo,
            horometro_virtual: nuevasHorasEquipo
          }
          await dbLocal.equipos.put(eqActualizado)
          setEquipos((prev) =>
            prev.map((item) =>
              item.codigo_equipo === eqActualizado.codigo_equipo ? eqActualizado : item
            )
          )

          setAlertaExito(
            `Reporte enviado en vivo para ${equipoActivo.codigo_equipo} (${modoIngreso}).`
          )
        } catch (errOnline) {
          // Solo encolar si es error de red/fetch; errores de esquema/permisos se muestran
          const esErrorRed =
            !navigator.onLine ||
            errOnline?.name === 'TypeError' ||
            /fetch|network/i.test(errOnline?.message || '')

          if (esErrorRed) {
            await guardarEnColaLocal()
            setAlertaExito(
              `Sin conexión estable: reporte de ${equipoActivo.codigo_equipo} guardado en cola offline.`
            )
          } else {
            throw errOnline
          }
        }
      } else {
        await guardarEnColaLocal()
        setAlertaExito(
          `Modo Offline: reporte de ${equipoActivo.codigo_equipo} guardado en cola local.`
        )
      }

      if (onSyncRequest) {
        await onSyncRequest()
      }

      // Cerrar checklist y volver a bloquear el ingreso manual
      equipoActivoRef.current = null
      setEquipoActivo(null)
      setSupervisorDelReporte(null)
      setRespuestas({})
      setFotoBase64(null)
      setObservaciones('')
      bloquearAccesoManual()
    } catch (err) {
      console.error('Error enviando reporte:', err)
      setAlertaError(`No se pudo guardar el reporte: ${err?.message || 'Error inesperado'}`)
    } finally {
      setEnviandoReporte(false)
    }
  }

  const handleCerrarOrden = async (e) => {
    if (e) e.preventDefault()
    if (!ordenActiva || cerrandoOrden) return

    setCerrandoOrden(true)
    setErrorCierre('')

    try {
      const textoCierre = comentarioCierre.trim() || 'Trabajo ejecutado y verificado'
      const fechaCierreIso = new Date().toISOString()

      if (navigator.onLine && configValida && supabase) {
        const urlFotoFinal = fotoCierre
          ? await subirFotoAlBucket(fotoCierre, `CIERRE_${ordenActiva.codigo_equipo}`)
          : null

        const { error } = await supabase
          .from('ordenes_mantenimiento')
          .update({
            estado_orden: 'completada',
            estado: 'completada',
            observacion_cierre: textoCierre,
            descripcion_cierre: textoCierre,
            notas_cierre: textoCierre,
            foto_cierre_url: urlFotoFinal,
            foto_cierre: urlFotoFinal,
            cerrado_por: `${usuario?.nombre_completo || 'Mecánico'} (${usuario?.codigo_interno || 'MEC'})`,
            fecha_cierre: fechaCierreIso
          })
          .eq('id', ordenActiva.id)

        if (error) throw error
      } else {
        await dbLocal.cola_cierres.add({
          orden_id: ordenActiva.id,
          codigo_equipo: ordenActiva.codigo_equipo,
          notas_cierre: textoCierre,
          foto_base64: fotoCierre,
          fecha_cierre: fechaCierreIso,
          sincronizado: 0
        })
      }

      // Quitar orden de la lista local al instante
      setOrdenes((prev) => prev.filter((o) => o.id !== ordenActiva.id))
      await dbLocal.ordenes_recibidas.delete(ordenActiva.id)

      setOrdenActiva(null)
      setComentarioCierre('')
      setFotoCierre(null)
      setAlertaExito(`Orden de ${ordenActiva.codigo_equipo} cerrada correctamente.`)

      if (onSyncRequest) {
        await onSyncRequest()
      }
      if (navigator.onLine) {
        await cargarOrdenes()
      }
    } catch (err) {
      console.error('Error al cerrar la orden:', err)
      setErrorCierre(`Error al cerrar la orden: ${err?.message || 'Intenta nuevamente'}`)
    } finally {
      setCerrandoOrden(false)
    }
  }

  // Vista 1: Checklist / Reporte activo del equipo escaneado o desbloqueado
  if (equipoActivo) {
    const estaBloqueadoRojo = equipoActivo.estado_actual === 'DETENIDA POR FALLA'
    const horometro = Number(equipoActivo.horometro_virtual) || 0
    const umbralLub = Number(equipoActivo.umbral_lubricacion_hrs) || 50
    const umbralPrev = Number(equipoActivo.umbral_preventivo_hrs) || 180
    const avanceLub = Math.min(100, Math.round(((horometro % umbralLub) / umbralLub) * 100))
    const avancePrev = Math.min(100, Math.round(((horometro % umbralPrev) / umbralPrev) * 100))

    return (
      <div className="space-y-4 pb-8">
        <button
          type="button"
          onClick={cerrarChecklist}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-cyan-400 bg-slate-800/80 border border-slate-700 px-3 py-2 rounded-xl"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver al escáner NFC
        </button>

        {/* Cabecera del Equipo */}
        <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 font-mono text-xs font-bold">
                {equipoActivo.codigo_equipo}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  estaBloqueadoRojo
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                }`}
              >
                {equipoActivo.estado_actual || 'EN MARCHA'}
              </span>
            </div>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-mono border ${
                modoIngreso === 'NFC'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              {modoIngreso === 'NFC' ? (
                <>
                  <Wifi className="w-3.5 h-3.5 rotate-90" />
                  INGRESO NFC
                </>
              ) : (
                <>
                  <KeyRound className="w-3.5 h-3.5" />
                  MANUAL · SUPERVISOR
                </>
              )}
            </span>
          </div>

          <h3 className="text-base font-bold text-white mt-1">{equipoActivo.descripcion}</h3>

          {modoIngreso === 'MANUAL_SUPERVISOR' && supervisorDelReporte && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Ingreso manual autorizado por:{' '}
                <strong>
                  {supervisorDelReporte.nombre_completo} ({supervisorDelReporte.codigo_interno})
                </strong>
              </span>
            </div>
          )}

          {estaBloqueadoRojo && (
            <div className="mt-2 p-2.5 rounded-xl bg-rose-500/20 border border-rose-500 text-rose-200 text-xs flex items-center gap-2">
              <XOctagon className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                <strong>EQUIPO BLOQUEADO EN ROJO:</strong> Como mecánico puedes registrar avances,
                pero solo un Supervisor/Auditor (TPM 360°) puede liberar la máquina tras validar en
                terreno con fotografía.
              </span>
            </div>
          )}

          {/* Indicador compacto de Horómetro Virtual */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="bg-slate-900/60 border border-slate-700/80 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Horómetro Virtual</span>
                <span className="font-mono text-white font-semibold">{horometro} h</span>
              </div>
              <div className="text-[10px] text-cyan-300 mb-1">Ciclo Lubricación ({umbralLub} h)</div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-cyan-400 rounded-full"
                  style={{ width: `${avanceLub}%` }}
                />
              </div>
            </div>
            <div className="bg-slate-900/60 border border-slate-700/80 rounded-xl p-2.5 flex flex-col justify-between">
              <div className="text-[11px] text-slate-400">Familia</div>
              <div className="text-xs font-semibold text-white truncate">{equipoActivo.familia}</div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden mt-1.5">
                <div
                  className={`h-full rounded-full ${
                    avancePrev >= 85 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ width: `${avancePrev}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={enviarReporte} className="space-y-4">
          {/* Tipo de registro y subsistema */}
          <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Tipo de registro</label>
              <select
                value={tipoRegistro}
                onChange={(e) => setTipoRegistro(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
              >
                {TIPOS_REGISTRO.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Subsistema afectado</label>
              <select
                value={subsistema}
                onChange={(e) => setSubsistema(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
              >
                {SUBSISTEMAS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Checklist Diario OK / OBS / FALLA */}
          <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-cyan-400" />
                Checklist Técnico ({puntosChecklist.length} puntos)
              </h4>
              {puntosChecklist.length > 0 && (
                <button
                  type="button"
                  onClick={marcarTodosOk}
                  className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 font-medium"
                >
                  Marcar todos OK
                </button>
              )}
            </div>

            {puntosChecklist.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">
                No hay plantilla de checklist cargada para la familia {equipoActivo.familia}.
              </p>
            ) : (
              <div className="space-y-3">
                {puntosChecklist.map((punto) => {
                  const valorActual = respuestas[punto.punto_inspeccion]
                  return (
                    <div
                      key={punto.id || `${punto.familia}-${punto.orden}`}
                      className="bg-slate-900/70 border border-slate-700/80 rounded-xl p-3 space-y-2.5"
                    >
                      <div>
                        <p className="text-sm font-semibold text-white">
                          {punto.orden}. {punto.punto_inspeccion}
                        </p>
                        {punto.criterio_tecnico && (
                          <p className="text-xs text-slate-400 mt-0.5">{punto.criterio_tecnico}</p>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => marcarPunto(punto.punto_inspeccion, 'OK')}
                          className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                            valorActual === 'OK'
                              ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                              : 'bg-slate-800 text-emerald-300 border-slate-700 hover:border-emerald-500/60'
                          }`}
                        >
                          OK
                        </button>
                        <button
                          type="button"
                          onClick={() => marcarPunto(punto.punto_inspeccion, 'OBS')}
                          className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                            valorActual === 'OBS'
                              ? 'bg-amber-500 text-slate-950 border-amber-400'
                              : 'bg-slate-800 text-amber-300 border-slate-700 hover:border-amber-500/60'
                          }`}
                        >
                          OBS
                        </button>
                        <button
                          type="button"
                          onClick={() => marcarPunto(punto.punto_inspeccion, 'FALLA')}
                          className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                            valorActual === 'FALLA'
                              ? 'bg-rose-500 text-white border-rose-400'
                              : 'bg-slate-800 text-rose-300 border-slate-700 hover:border-rose-500/60'
                          }`}
                        >
                          FALLA
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Horas, tiempos y observaciones */}
          <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Horas turno</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  disabled={estaBloqueadoRojo}
                  value={estaBloqueadoRojo ? '0' : horasTurno}
                  onChange={(e) => setHorasTurno(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Parada (min)</label>
                <input
                  type="number"
                  min="0"
                  value={tiempoParadaMin}
                  onChange={(e) => setTiempoParadaMin(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Reparación (min)</label>
                <input
                  type="number"
                  min="0"
                  value={tiempoReparacionMin}
                  onChange={(e) => setTiempoReparacionMin(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                Observaciones técnicas / Repuestos
              </label>
              <textarea
                rows={3}
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Detalle hallazgos, trabajos realizados o repuestos requeridos..."
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            {/* Evidencia fotográfica */}
            <div className="space-y-2">
              <label className="inline-flex items-center justify-center gap-2 w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 text-sm font-medium text-cyan-300 cursor-pointer">
                <Camera className="w-4 h-4" />
                {comprimiendoFoto
                  ? 'Comprimiendo fotografía...'
                  : fotoBase64
                    ? 'Cambiar fotografía de evidencia'
                    : 'Tomar o adjuntar fotografía'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={manejarFotoReporte}
                  className="hidden"
                />
              </label>

              {fotoBase64 && (
                <div className="relative rounded-xl overflow-hidden border border-slate-700">
                  <img
                    src={fotoBase64}
                    alt="Evidencia"
                    className="w-full max-h-52 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setFotoBase64(null)}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-950/80 text-white hover:bg-rose-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {alertaError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{alertaError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={enviandoReporte || comprimiendoFoto}
            className="w-full py-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition"
          >
            {enviandoReporte ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Guardando reporte...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                {enLinea ? 'Enviar Reporte en Vivo' : 'Guardar Reporte Offline'}
              </>
            )}
          </button>
        </form>
      </div>
    )
  }

  // Vista 2: Pantalla principal del mecánico (NFC siempre activo + Emergencia con PIN Supervisor + Órdenes)
  return (
    <div className="space-y-5">
      {/* Encabezado del turno */}
      <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/20 text-cyan-400">
            <Wrench className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-mono text-cyan-400">{usuario?.codigo_interno}</p>
            <h2 className="text-base font-bold text-white leading-tight">
              {usuario?.nombre_completo}
            </h2>
            <p className="text-xs text-slate-400">{usuario?.especialidad}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            cargarCatalogos()
            cargarOrdenes()
          }}
          className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
          title="Actualizar datos"
        >
          <RefreshCw
            className={`w-4 h-4 ${cargandoCatalogos || cargandoOrdenes ? 'animate-spin' : ''}`}
          />
        </button>
      </div>

      {/* Pestañas */}
      <div className="grid grid-cols-2 gap-2 bg-slate-900/70 p-1 rounded-xl border border-slate-700">
        <button
          type="button"
          onClick={() => setTab('escaner')}
          className={`py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
            tab === 'escaner'
              ? 'bg-cyan-500 text-slate-950'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Wifi className="w-4 h-4 rotate-90" />
          Escáner NFC
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('ordenes')
            cargarOrdenes()
          }}
          className={`py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
            tab === 'ordenes'
              ? 'bg-cyan-500 text-slate-950'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          Órdenes Recibidas
          {ordenes.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                tab === 'ordenes'
                  ? 'bg-slate-950 text-cyan-300'
                  : 'bg-rose-500 text-white'
              }`}
            >
              {ordenes.length}
            </span>
          )}
        </button>
      </div>

      {alertaExito && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/50 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="flex-1">{alertaExito}</span>
          <button
            type="button"
            onClick={() => setAlertaExito('')}
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {tab === 'escaner' ? (
        <div className="space-y-4">
          {/* Tarjeta principal: Lector Web NFC siempre activo */}
          <div className="bg-[#1E293B] border border-cyan-500/40 rounded-2xl p-6 text-center space-y-4">
            <div
              className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border ${
                escaneandoNFC
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 animate-pulse'
                  : 'bg-cyan-500/15 border-cyan-400/50 text-cyan-300'
              }`}
            >
              <Wifi className="w-8 h-8 rotate-90" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-white">Validación Presencial por NFC</h3>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                Acerca la parte trasera del teléfono a la placa magnética del equipo para abrir su
                checklist automáticamente.
              </p>
            </div>

            {!soportaNFC && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs text-left flex items-start gap-2">
                <Ban className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Este navegador o dispositivo no soporta lectura <strong>Web NFC</strong>. Para
                  escanear placas físicas abre la app en <strong>Android con Microsoft Edge</strong>{' '}
                  o <strong>Google Chrome</strong>.
                </span>
              </div>
            )}

            {mensajeNFC && escaneandoNFC && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{mensajeNFC}</span>
              </div>
            )}

            {errorNFC && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs text-left space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{errorNFC}</span>
                </div>
                {ultimoTextoLeido && (
                  <p className="font-mono text-[11px] bg-slate-950/60 border border-rose-500/30 rounded-lg p-2 text-rose-100 break-all">
                    Texto exacto leído en el chip: {ultimoTextoLeido}
                  </p>
                )}
                {soportaNFC && !escaneandoNFC && (
                  <button
                    type="button"
                    onClick={() => iniciarEscaneoNFC({ limpiarExito: true })}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-200 hover:text-white underline underline-offset-2"
                  >
                    <Wifi className="w-3.5 h-3.5 rotate-90" />
                    Reactivar lector NFC
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Botón secundario bloqueado por PIN de supervisor (sin simulador ni lista abierta) */}
          <div className="bg-[#1E293B]/70 border border-slate-700 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-400" />
                ¿Equipo sin placa NFC o etiqueta dañada?
              </p>
              <p className="text-[11px] text-slate-400">
                El acceso manual requiere autorización presencial con PIN de supervisor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPinSupervisor('')
                setErrorPinSupervisor('')
                setManualDesbloqueado(false)
                setSupervisorAutorizador(null)
                setCodigoManualSeleccionado('')
                setMostrarModalManual(true)
              }}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition"
            >
              <KeyRound className="w-4 h-4" />
              Ingreso manual (Requiere PIN Supervisor)
            </button>
          </div>

          {/* Control manual de respaldo en ubicación discreta (oculto por defecto) */}
          {soportaNFC && (
            <div className="flex flex-col items-end pt-1">
              <button
                type="button"
                onClick={() => setMostrarControlNFC((prev) => !prev)}
                className="text-[11px] text-slate-500/70 hover:text-slate-300 px-2 py-1 transition"
              >
                {mostrarControlNFC ? 'Ocultar opciones NFC' : 'Opciones NFC'}
              </button>

              {mostrarControlNFC && (
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => iniciarEscaneoNFC({ limpiarExito: true })}
                    disabled={escaneandoNFC}
                    className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-1.5 transition"
                  >
                    <Wifi className="w-3 h-3 rotate-90" />
                    Iniciar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      detenerEscaneoNFC()
                      setMensajeNFC('')
                    }}
                    disabled={!escaneandoNFC}
                    className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-1.5 transition"
                  >
                    <X className="w-3 h-3" />
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Pestaña de Órdenes Recibidas */
        <div className="space-y-3">
          {cargandoOrdenes && ordenes.length === 0 ? (
            <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-6 text-center text-sm text-slate-400">
              Cargando órdenes de mantenimiento...
            </div>
          ) : ordenes.length === 0 ? (
            <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-6 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <p className="text-sm font-semibold text-white">Sin órdenes pendientes</p>
              <p className="text-xs text-slate-400">
                Cuando supervisión envíe una orden preventiva o correctiva aparecerá aquí.
              </p>
            </div>
          ) : (
            ordenes.map((ord) => {
              const esCorrectiva = String(ord.tipo_mantenimiento || ord.tipo || '')
                .toLowerCase()
                .includes('correctiv')
              return (
                <div
                  key={ord.id}
                  className={`bg-[#1E293B] rounded-2xl p-4 space-y-2.5 border ${
                    esCorrectiva ? 'border-rose-500/70' : 'border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-600 font-mono text-xs font-bold text-white">
                        {ord.codigo_equipo}
                      </span>
                      <span
                        className={`text-[10px] uppercase px-2 py-0.5 rounded-full font-bold ${
                          esCorrectiva
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                            : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        }`}
                      >
                        {ord.tipo_mantenimiento || ord.tipo || 'Orden'}
                      </span>
                    </div>
                    {(ord.fecha_programada || ord.fecha_sugerida) && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-300 font-mono">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {ord.fecha_programada || ord.fecha_sugerida}
                      </span>
                    )}
                  </div>

                  {(ord.subsistema_objetivo || ord.subsistema) && (
                    <p className="text-xs text-cyan-300 font-medium">
                      {ord.subsistema_objetivo || ord.subsistema}
                    </p>
                  )}

                  <p className="text-sm text-slate-100">
                    {ord.razones_tecnicas || ord.descripcion || 'Sin descripción adicional.'}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-700/70">
                    <span>
                      Emitida por: {ord.emitido_por || ord.creada_por || ord.supervisor || 'Supervisión'}
                    </span>
                    {(ord.fecha_emision || ord.created_at) && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(ord.fecha_emision || ord.created_at).toLocaleString('es-CL')}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setOrdenActiva(ord)
                      setComentarioCierre('')
                      setFotoCierre(null)
                      setErrorCierre('')
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
                  >
                    Registrar Ejecución y Cerrar Orden
                  </button>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Modal: Autorización por PIN de Supervisor y Selector Manual de Emergencia */}
      {mostrarModalManual && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-[#1E293B] border border-amber-500/50 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                <ShieldCheck className="w-5 h-5" />
                {manualDesbloqueado ? 'Acceso Manual Autorizado' : 'Autorización de Supervisor'}
              </div>
              <button
                type="button"
                onClick={bloquearAccesoManual}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!manualDesbloqueado ? (
              <>
                <p className="text-xs text-slate-300 text-center">
                  Ingresa el PIN de 4 dígitos de un supervisor para habilitar el ingreso manual de
                  emergencia.
                </p>

                <div className="flex justify-center gap-3 py-1">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full border-2 ${
                        pinSupervisor.length > i
                          ? 'bg-amber-400 border-amber-400'
                          : 'border-slate-500'
                      }`}
                    />
                  ))}
                </div>

                {errorPinSupervisor && (
                  <p className="text-xs text-center text-rose-400 font-medium">
                    {errorPinSupervisor}
                  </p>
                )}

                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Cerrar', '0', 'Borrar'].map(
                    (tecla) => (
                      <button
                        key={tecla}
                        type="button"
                        onClick={() => {
                          if (tecla === 'Cerrar') {
                            bloquearAccesoManual()
                          } else if (tecla === 'Borrar') {
                            setPinSupervisor((prev) => prev.slice(0, -1))
                            setErrorPinSupervisor('')
                          } else {
                            presionarDigitoSupervisor(tecla)
                          }
                        }}
                        className={`py-3 rounded-xl font-bold transition ${
                          tecla === 'Cerrar' || tecla === 'Borrar'
                            ? 'bg-slate-800 text-slate-300 text-xs'
                            : 'bg-slate-700/70 hover:bg-amber-500/30 text-white text-lg'
                        }`}
                      >
                        {tecla}
                      </button>
                    )
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Autoriza:{' '}
                    <strong>
                      {supervisorAutorizador?.nombre_completo} (
                      {supervisorAutorizador?.codigo_interno})
                    </strong>
                  </span>
                </div>

                <div>
                  <label className="block text-xs text-slate-300 mb-1.5">
                    Selecciona la máquina (se registrará como MANUAL_SUPERVISOR)
                  </label>
                  <select
                    value={codigoManualSeleccionado}
                    onChange={(e) => setCodigoManualSeleccionado(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-amber-400"
                  >
                    <option value="">-- Elegir equipo --</option>
                    {equipos.map((eq) => (
                      <option key={eq.codigo_equipo} value={eq.codigo_equipo}>
                        {eq.codigo_equipo} — {eq.descripcion}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={!codigoManualSeleccionado}
                    onClick={confirmarEquipoManual}
                    className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold text-sm transition"
                  >
                    Abrir Checklist Manual
                  </button>
                  <button
                    type="button"
                    onClick={bloquearAccesoManual}
                    className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
                  >
                    Cancelar y Volver a Bloquear
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Cierre de Orden de Mantenimiento */}
      {ordenActiva && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCerrarOrden}
            className="w-full max-w-md bg-[#1E293B] border border-slate-700 rounded-2xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono text-emerald-400">
                  CERRAR ORDEN · {ordenActiva.codigo_equipo}
                </p>
                <h3 className="text-base font-bold text-white">Registrar Ejecución</h3>
              </div>
              <button
                type="button"
                disabled={cerrandoOrden}
                onClick={() => setOrdenActiva(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Trabajo realizado / observación de cierre
              </label>
              <textarea
                rows={3}
                value={comentarioCierre}
                onChange={(e) => setComentarioCierre(e.target.value)}
                placeholder="Ej: Reparado, manguera reemplazada y prueba operativa OK."
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="space-y-2">
              <label className="inline-flex items-center justify-center gap-2 w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 text-xs font-semibold text-cyan-300 cursor-pointer">
                <Camera className="w-4 h-4" />
                {comprimiendoFotoCierre
                  ? 'Comprimiendo foto...'
                  : fotoCierre
                    ? 'Cambiar foto de cierre'
                    : 'Adjuntar foto de evidencia de cierre'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={manejarFotoCierre}
                  className="hidden"
                />
              </label>
              {fotoCierre && (
                <img
                  src={fotoCierre}
                  alt="Foto de cierre"
                  className="w-full max-h-40 object-cover rounded-xl border border-slate-700"
                />
              )}
            </div>

            {errorCierre && (
              <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/40 rounded-xl p-2.5">
                {errorCierre}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={cerrandoOrden}
                onClick={() => setOrdenActiva(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={cerrandoOrden || comprimiendoFotoCierre}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {cerrandoOrden ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Cerrando...
                  </>
                ) : (
                  'Confirmar y Cerrar'
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}