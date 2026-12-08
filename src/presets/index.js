const SELF_ORIGIN =
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'http://localhost:5173'

export const PRESETS = [
  {
    id: 'inspector-self',
    label: 'Inspector Built-in (Valid)',
    badge: 'PASS 100%',
    badgeType: 'pass',
    description: 'Konfigurasi publik milik Agentic Web Inspector sendiri — 1 front_man, 2 sub-agen auditor & fixer, 2 website actions.',
    manifest: {
      spec_version: '0.3',
      brand: {
        name: 'Agentic Web Inspector',
        description: 'Browser-based conformance inspector, visual multi-agent network builder, and BYOK runtime sandbox for the Open Agentic Web.'
      },
      networks: [
        {
          name: 'inspector_suite',
          front_man: 'inspector_concierge',
          hocon: './inspector_suite.network.json',
          description: 'Built-in multi-agent assistant for auditing Open Agentic Web manifests and generating compliant JSON fixes.'
        }
      ],
      llm_router: {
        mode: 'byok',
        default_provider: 'gemini',
        default_model: 'gemini-2.5-flash',
        supported_providers: ['gemini', 'openai', 'openrouter']
      },
      allowed_peers: [],
      peer_policy: {
        mode: 'closed',
        deny_origins: []
      },
      actions: {
        agentTools: ['inspect_current_workspace', 'apply_json_patch']
      },
      linking: {
        links_file: './links.json'
      }
    },
    network: {
      metadata: {
        description: 'Agentic Web Inspector built-in auditing and configuration repair network.',
        version: '0.3.0'
      },
      llm_config: {
        model_name: 'gemini-2.5-flash'
      },
      tools: [
        {
          name: 'inspector_concierge',
          function: {
            description: 'Primary entry point that coordinates manifest conformance checks, CORS diagnostics, and configuration fixes.',
            parameters: {
              type: 'object',
              properties: {
                inquiry: { type: 'string', description: 'Developer question or audit request.' }
              },
              required: ['inquiry']
            }
          },
          instructions: 'You are the front_man agent for Agentic Web Inspector. Delegate conformance analysis to manifest_auditor and repair generation to config_fixer. Never fabricate results.',
          tools: ['manifest_auditor', 'config_fixer', 'website_inspect_current_workspace']
        },
        {
          name: 'manifest_auditor',
          function: {
            description: 'Audits agent-manifest.json, .network.json, and links.json against MVP Profile 0.3 rules.',
            parameters: {
              type: 'object',
              properties: {
                manifest_json: { type: 'string' }
              },
              required: ['manifest_json']
            }
          },
          instructions: 'Inspect the supplied configuration against MVP Profile 0.3 rules: front_man reachability, peer_policy safety, allowed_peers whitelisting, and circular loop checks.',
          tools: []
        },
        {
          name: 'config_fixer',
          function: {
            description: 'Generates minimal, spec-compliant JSON patches for broken configurations.',
            parameters: {
              type: 'object',
              properties: {
                issues_summary: { type: 'string' },
                target_file: { type: 'string', enum: ['agent-manifest.json', 'network.json', 'links.json'] }
              },
              required: ['issues_summary', 'target_file']
            }
          },
          instructions: 'Produce clean JSON patches without dropping unrelated user metadata. Apply workspace edits via website_apply_json_patch.',
          tools: ['website_apply_json_patch']
        }
      ]
    },
    links: {
      version: 1,
      networks: {
        inspector_suite: {}
      }
    }
  },
  {
    id: 'broken-showcase',
    label: 'Broken Manifest Showcase',
    badge: '5 ERRORS',
    badgeType: 'error',
    description: 'Sengaja berisi 5 kesalahan umum (front_man salah, peer tidak di-whitelist, website action belum dideklarasi, circular loop, dan bocoran API key).',
    manifest: {
      spec_version: '0.2',
      brand: {
        name: 'QuickShop Demo (Broken)',
        description: 'Contoh konfigurasi bermasalah untuk demo Live Conformance Inspector.'
      },
      networks: [
        {
          name: 'shop_assistant',
          front_man: 'support_bot_wrong_name',
          hocon: './shop_assistant.network.json'
        }
      ],
      llm_router: {
        mode: 'byok',
        default_provider: 'gemini',
        leaked_test_key: 'AIzaSyFakeLeakedKeyForDemoValidation12345'
      },
      allowed_peers: [],
      peer_policy: {
        mode: 'closed',
        deny_origins: []
      },
      actions: {
        agentTools: ['add_to_cart']
      },
      linking: {
        links_file: './links.json'
      }
    },
    network: {
      metadata: {
        description: 'Broken commerce network with cycle and unwhitelisted peer.'
      },
      tools: [
        {
          name: 'triage_agent',
          function: {
            description: 'Routes customer questions to billing or external logistics peer.'
          },
          instructions: 'Handle incoming shop inquiries and delegate to billing_agent or logistics_peer.',
          tools: ['billing_agent', 'website_checkout_order', 'logistics_peer']
        },
        {
          name: 'billing_agent',
          function: {
            description: 'Checks invoice status and escalates refunds.'
          },
          instructions: 'Verify invoices and forward refund requests to refund_agent.',
          tools: ['refund_agent']
        },
        {
          name: 'refund_agent',
          function: {
            description: 'Processes refunds and accidentally loops back to billing_agent.'
          },
          instructions: 'Process eligible refunds and check back with billing_agent.',
          tools: ['billing_agent']
        }
      ]
    },
    links: {
      version: 1,
      networks: {
        shop_assistant: {
          logistics_peer: '[https://shipping-partner.example.com/agent-manifest.json](https://shipping-partner.example.com/agent-manifest.json)'
        }
      }
    }
  },
  {
    id: 'cross-site-peer',
    label: 'Cross-Site Peer Network',
    badge: 'PEER DEMO',
    badgeType: 'info',
    description: 'Jaringan multi-agen yang terhubung aman ke peer agent lintas situs dengan allowed_peers & consent flow siap uji.',
    manifest: {
      spec_version: '0.3',
      brand: {
        name: 'Aceh Coffee & Travel Concierge',
        description: 'Multi-agent showcase demonstrating safe cross-site peer delegation with visitor consent.'
      },
      networks: [
        {
          name: 'travel_mesh',
          front_man: 'trip_planner',
          hocon: './travel_mesh.network.json',
          description: 'Coordinates local itinerary planning and calls external peer agents for audits & hotel lookups.'
        }
      ],
      llm_router: {
        mode: 'byok',
        default_provider: 'gemini',
        default_model: 'gemini-2.5-flash'
      },
      allowed_peers: [
        SELF_ORIGIN,
        '[https://hotel-peer.openagenticweb.dev](https://hotel-peer.openagenticweb.dev)'
      ],
      peer_policy: {
        mode: 'closed',
        deny_origins: []
      },
      actions: {
        agentTools: ['save_itinerary', 'highlight_map_pin']
      },
      linking: {
        links_file: './links.json'
      }
    },
    network: {
      metadata: {
        description: 'Cross-site travel planner network.',
        version: '0.3.0'
      },
      tools: [
        {
          name: 'trip_planner',
          function: {
            description: 'Front man that plans trips and delegates lodging or manifest checks to peer sites.'
          },
          instructions: 'Help users plan trips. Use local_guide for local spots, hotel_peer for lodging availability, and inspector_peer for manifest verification. Always respect visitor consent before contacting peers.',
          tools: ['local_guide', 'hotel_peer', 'inspector_peer', 'website_save_itinerary']
        },
        {
          name: 'local_guide',
          function: {
            description: 'Recommends coffee shops and cultural landmarks and pins them on the page.'
          },
          instructions: 'Recommend curated local spots and call website_highlight_map_pin to highlight locations.',
          tools: ['website_highlight_map_pin']
        }
      ]
    },
    links: {
      version: 1,
      networks: {
        travel_mesh: {
          hotel_peer: '[https://hotel-peer.openagenticweb.dev/agent-manifest.json](https://hotel-peer.openagenticweb.dev/agent-manifest.json)',
          inspector_peer: `${SELF_ORIGIN}/agent-manifest.json`
        }
      }
    }
  }
]