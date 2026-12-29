// Ready setup by business type (8.10): stages, lead fields, lists, messages, an after-sale process and a shorter menu.
// Everything here is only a starting point that is copied into a business line once; the owner then changes it freely.
import type { FieldType } from './fields';
import { BUSINESS_PAGES, cleanHidden } from './nav';

export const STAGE_COLORS = ['#e4e2ec', '#d6e6fb', '#f9e7c5', '#f7d3dc', '#e3d9f7', '#d5efe9', '#fbe0cf', '#dfe8d2'];

export type PackLanguage = 'en' | 'hi';
/** Text in English and Hindi. */
export type Both = readonly [en: string, hi: string];
export interface PackStage { name: string; win?: number; followUp?: number; sla?: number }
export interface PackField { label: string; type: FieldType; options?: string[]; dealValue?: boolean }
export interface PackStep { name: string; days: number; pay?: number; how?: string }
export interface BusinessPack {
  key: string; label: string; example: string; pipeline: string; stages: PackStage[]; fields: PackField[]; sources: string[]; lostReasons: string[]; labels: string[];
  script: { title: Both; body: Both }; replies: { title: Both; body: Both }[]; email: { name: string; subject: Both; body: Both };
  process: { name: string; steps: PackStep[] };
  /** Business pages of the menu this kind of business uses; the other business pages are put away. */
  pages: string[];
}

export const packHidden = (p: BusinessPack) => cleanHidden(BUSINESS_PAGES.filter((h) => !p.pages.includes(h)));

const WON: PackStage = { name: 'Won' }, LOST: PackStage = { name: 'Lost' };
const NOT_REACHABLE = ['Not reachable', 'Wrong number', 'Duplicate enquiry'];

export const BUSINESS_PACKS: BusinessPack[] = [
  {
    key: 'education', label: 'Coaching / Classes', example: 'Tuition, competitive exams, skill classes, institutes', pipeline: 'Admissions',
    stages: [{ name: 'New enquiry', win: 10 }, { name: 'Called', win: 20, followUp: 2 }, { name: 'Demo class booked', win: 40, followUp: 1 }, { name: 'Demo attended', win: 60, followUp: 1, sla: 5 }, { name: 'Fee discussed', win: 75, followUp: 2, sla: 7 }, { name: 'Admission done' }, LOST],
    fields: [
      { label: 'Class or course', type: 'text' }, { label: 'Board or exam', type: 'dropdown', options: ['CBSE', 'ICSE', 'State board', 'JEE', 'NEET', 'Government exam', 'Other'] }, { label: 'Student name', type: 'text' }, { label: 'Parent mobile', type: 'phone' },
      { label: 'Preferred batch', type: 'dropdown', options: ['Morning', 'Afternoon', 'Evening', 'Weekend', 'Online'] }, { label: 'Fee quoted', type: 'currency', dealValue: true },
    ],
    sources: ['School visit', 'Pamphlet', 'Old student'], lostReasons: ['Fee too high', 'Joined another institute', 'Batch time does not suit', 'Too far', ...NOT_REACHABLE], labels: ['Scholarship', 'Sibling'],
    script: {
      title: ['First call to a new enquiry', 'नई पूछताछ पर पहली कॉल'],
      body: ['1. Say who you are and which institute.\n2. Ask the class or exam, and the marks last time.\n3. Ask which subject is difficult.\n4. Tell them about the batch that fits, in two lines.\n5. Invite the student and a parent for a free demo class. Fix the day and time.\n6. Send the address on WhatsApp.', '1. अपना और संस्थान का नाम बताएँ।\n2. क्लास या परीक्षा और पिछले नंबर पूछें।\n3. पूछें कि कौन सा विषय मुश्किल लगता है।\n4. जो बैच ठीक बैठे, उसके बारे में दो लाइन में बताएँ।\n5. छात्र और माता-पिता को मुफ़्त demo class में बुलाएँ। दिन और समय तय करें।\n6. पता WhatsApp पर भेजें।'],
    },
    replies: [
      { title: ['Demo class invite', 'Demo class का बुलावा'], body: ['Hello {name}, your free demo class is fixed. Please come 10 minutes early with a notebook. Reply here if you need another time.', 'नमस्ते {name}, आपकी मुफ़्त demo class तय है। कृपया notebook लेकर 10 मिनट पहले आएँ। दूसरा समय चाहिए तो यहीं बता दें।'] },
      { title: ['After the demo', 'Demo के बाद'], body: ['Hello {name}, how did you like the demo class? Seats in this batch are limited. Shall I keep one for you?', 'नमस्ते {name}, demo class कैसी लगी? इस बैच में सीटें सीमित हैं। क्या आपके लिए एक सीट रख दूँ?'] },
      { title: ['Fee reminder', 'फ़ीस की याद'], body: ['Hello {name}, a small reminder that the fee is due. You can pay by UPI and send the screenshot here. Thank you.', 'नमस्ते {name}, याद दिला दें कि फ़ीस बाकी है। आप UPI से देकर screenshot यहीं भेज सकते हैं। धन्यवाद।'] },
    ],
    email: { name: 'admission_details', subject: ['Admission details', 'Admission की जानकारी'], body: ['Hello {{1}},\n\nThank you for your interest. To complete the admission please bring:\n- Two passport photos\n- Last marksheet\n- ID proof of the student\n\nWrite back if you have any question.', 'नमस्ते {{1}},\n\nआपकी रुचि के लिए धन्यवाद। Admission पूरा करने के लिए कृपया ये लाएँ:\n- दो passport photo\n- पिछली marksheet\n- छात्र का ID proof\n\nकोई सवाल हो तो जवाब लिखें।'] },
    process: { name: 'New admission', steps: [{ name: 'Collect form, photos and marksheet', days: 1 }, { name: 'Take the first instalment', days: 1 }, { name: 'Add to batch and group', days: 2 }, { name: 'Give books and timetable', days: 3 }, { name: 'Call the parent after one week', days: 7, how: 'Ask how the classes are going and note any problem.' }] },
    pages: ['/app/booking', '/app/access', '/app/campaigns', '/app/events', '/app/videos', '/app/courses', '/app/tests', '/app/batches', '/app/certificates', '/app/gallery'],
  },
  {
    key: 'healthcare', label: 'Clinic / Healthcare', example: 'Doctor, dentist, physiotherapy, diagnostics, wellness', pipeline: 'Appointments',
    stages: [{ name: 'New enquiry', win: 20 }, { name: 'Appointment booked', win: 50, followUp: 1 }, { name: 'Visited', win: 65, followUp: 2 }, { name: 'Treatment plan given', win: 80, followUp: 3, sla: 10 }, { name: 'Treatment started' }, { name: 'Did not go ahead' }],
    fields: [
      { label: 'Reason for visit', type: 'text' }, { label: 'Age', type: 'number' }, { label: 'Gender', type: 'dropdown', options: ['Female', 'Male', 'Other'] }, { label: 'Doctor', type: 'text' }, { label: 'First visit or follow-up', type: 'dropdown', options: ['First visit', 'Follow-up'] },
      { label: 'Estimate given', type: 'currency', dealValue: true },
    ],
    sources: ['Doctor referral', 'Google Maps', 'Health camp', 'Old patient'], lostReasons: ['Cost', 'Went to another doctor', 'Did not come', 'Feeling better', ...NOT_REACHABLE], labels: ['Senior citizen', 'Insurance'],
    script: {
      title: ['Booking an appointment', 'Appointment लेना'],
      body: ['1. Greet and give the clinic name.\n2. Ask the reason for the visit in a few words. If it is an emergency, ask them to come at once or call 112.\n3. Offer two times.\n4. Take the name, age and mobile.\n5. Tell the consultation fee.\n6. Ask them to bring old reports. Send the location on WhatsApp.', '1. नमस्ते कहें और clinic का नाम बताएँ।\n2. आने का कारण थोड़े शब्दों में पूछें। Emergency हो तो तुरंत आने या 112 पर कॉल करने को कहें।\n3. दो समय बताएँ।\n4. नाम, उम्र और मोबाइल लें।\n5. Consultation fee बताएँ।\n6. पुरानी reports साथ लाने को कहें। Location WhatsApp पर भेजें।'],
    },
    replies: [
      { title: ['Appointment confirmed', 'Appointment पक्की'], body: ['Hello {name}, your appointment is confirmed. Please bring your old reports and come 10 minutes early. Reply here to change the time.', 'नमस्ते {name}, आपकी appointment पक्की है। कृपया पुरानी reports लाएँ और 10 मिनट पहले आएँ। समय बदलना हो तो यहीं लिखें।'] },
      { title: ['Missed visit', 'आ नहीं पाए'], body: ['Hello {name}, we missed you today. Shall we fix another time for you?', 'नमस्ते {name}, आज आप नहीं आ पाए। क्या आपके लिए दूसरा समय रख दें?'] },
      { title: ['After the visit', 'मिलने के बाद'], body: ['Hello {name}, hope you are feeling better. Please take the medicines as told, and message us here if you have any trouble.', 'नमस्ते {name}, आशा है आप पहले से ठीक हैं। दवाइयाँ बताए अनुसार लें, और कोई परेशानी हो तो यहीं लिखें।'] },
    ],
    email: { name: 'visit_details', subject: ['Your visit', 'आपकी visit'], body: ['Hello {{1}},\n\nThank you for choosing us. Please bring your old reports and the list of medicines you take now.\n\nReply to this email to change the time.', 'नमस्ते {{1}},\n\nहमें चुनने के लिए धन्यवाद। कृपया पुरानी reports और अभी चल रही दवाइयों की सूची साथ लाएँ।\n\nसमय बदलना हो तो इस email का जवाब दें।'] },
    process: { name: 'Treatment', steps: [{ name: 'Explain the plan and take consent', days: 0 }, { name: 'Take the payment', days: 1 }, { name: 'Book the next visits', days: 1 }, { name: 'Call after three days', days: 3, how: 'Ask how the patient is feeling. Tell the doctor if anything is wrong.' }, { name: 'Ask for a review', days: 10 }] },
    pages: ['/app/booking', '/app/pos', '/app/inventory', '/app/gallery', '/app/access'],
  },
  {
    key: 'retail', label: 'Shop / Retail', example: 'Clothing, electronics, furniture, grocery, wholesale', pipeline: 'Sales',
    stages: [{ name: 'New enquiry', win: 20 }, { name: 'Price shared', win: 40, followUp: 1 }, { name: 'Visited the shop', win: 60, followUp: 1 }, { name: 'Order confirmed', win: 90, followUp: 1, sla: 3 }, { name: 'Sold' }, LOST],
    fields: [{ label: 'Product wanted', type: 'text' }, { label: 'Quantity', type: 'number' }, { label: 'Size or colour', type: 'text' }, { label: 'Buying for', type: 'dropdown', options: ['Own use', 'Resale', 'Gift'] }, { label: 'Delivery', type: 'dropdown', options: ['Pick up from shop', 'Home delivery', 'Courier'] }, { label: 'Order value', type: 'currency', dealValue: true }],
    sources: ['Shop visit', 'Instagram shop', 'Google Maps', 'Old customer'], lostReasons: ['Price too high', 'Not in stock', 'Bought elsewhere', 'Delivery too slow', ...NOT_REACHABLE], labels: ['Wholesale', 'Regular customer'],
    script: {
      title: ['Customer asks for a price', 'ग्राहक दाम पूछे'],
      body: ['1. Ask which product, size and how many.\n2. Tell the price with GST and what is included.\n3. Say if it is in stock.\n4. Offer one better and one cheaper choice.\n5. Ask: pick up or delivery?\n6. Take the order and an advance, or fix a time to visit.', '1. पूछें कौन सा सामान, कौन सा size और कितने।\n2. GST सहित दाम और साथ में क्या मिलेगा बताएँ।\n3. बताएँ कि stock में है या नहीं।\n4. एक बेहतर और एक सस्ता विकल्प दें।\n5. पूछें: दुकान से लेंगे या delivery?\n6. Order और advance लें, या आने का समय तय करें।'],
    },
    replies: [
      { title: ['In stock', 'Stock में है'], body: ['Hello {name}, yes, it is in stock. Shall I keep one for you, or would you like home delivery?', 'नमस्ते {name}, जी हाँ, यह stock में है। आपके लिए रख दूँ या घर पर delivery चाहिए?'] },
      { title: ['Order packed', 'Order तैयार'], body: ['Hello {name}, your order is packed. Please send your full address with PIN code, or tell us when you will pick it up.', 'नमस्ते {name}, आपका order तैयार है। कृपया PIN code सहित पूरा पता भेजें, या बताएँ कि कब लेने आएँगे।'] },
      { title: ['Thank you', 'धन्यवाद'], body: ['Thank you for shopping with us, {name}. If anything is not right, message us here and we will help.', 'हमसे ख़रीदने के लिए धन्यवाद, {name}। कुछ ठीक न लगे तो यहीं लिखें, हम मदद करेंगे।'] },
    ],
    email: { name: 'order_received', subject: ['We have your order', 'आपका order मिल गया'], body: ['Hello {{1}},\n\nThank you for your order. We are packing it and will tell you when it leaves.\n\nReply to this email for any change.', 'नमस्ते {{1}},\n\nआपके order के लिए धन्यवाद। हम इसे तैयार कर रहे हैं और भेजते ही बता देंगे।\n\nकुछ बदलना हो तो इस email का जवाब दें।'] },
    process: { name: 'Order delivery', steps: [{ name: 'Check stock and pack', days: 1 }, { name: 'Make the bill', days: 1 }, { name: 'Take the full payment', days: 1 }, { name: 'Hand over or send', days: 2 }, { name: 'Ask if everything is fine', days: 5 }] },
    pages: ['/app/pos', '/app/store', '/app/orders', '/app/shipments', '/app/inventory', '/app/gallery', '/app/partners', '/app/field'],
  },
  {
    key: 'design_services', label: 'Agency', example: 'Marketing, design, branding, photography, video', pipeline: 'New clients',
    stages: [{ name: 'New enquiry', win: 10 }, { name: 'Brief taken', win: 30, followUp: 2 }, { name: 'Proposal sent', win: 50, followUp: 2, sla: 7 }, { name: 'Negotiation', win: 70, followUp: 2, sla: 7 }, { name: 'Contract sent', win: 90, followUp: 1 }, WON, LOST],
    fields: [{ label: 'Company name', type: 'text' }, { label: 'Service needed', type: 'multiselect', options: ['Social media', 'Ads', 'SEO', 'Logo and branding', 'Website', 'Video', 'Print'] }, { label: 'Website or page now', type: 'url' }, { label: 'One time or monthly', type: 'dropdown', options: ['One time', 'Monthly'] }, { label: 'Wants to start by', type: 'date' }, { label: 'Budget', type: 'currency', dealValue: true }],
    sources: ['LinkedIn', 'Portfolio website', 'Old client'], lostReasons: ['Budget too low', 'Chose another agency', 'Doing it in-house', 'Project put off', ...NOT_REACHABLE], labels: ['Monthly client', 'Urgent'],
    script: {
      title: ['Taking the brief', 'Brief लेना'],
      body: ['1. Ask what the business sells and to whom.\n2. Ask what they have tried and what did not work.\n3. Ask for one result they want in three months.\n4. Ask the budget range and who decides.\n5. Tell when the proposal will reach them.\n6. Book the next call now.', '1. पूछें कि बिज़नेस क्या बेचता है और किसको।\n2. पूछें कि अब तक क्या किया और क्या काम नहीं आया।\n3. तीन महीने में कौन सा एक नतीजा चाहिए, यह पूछें।\n4. Budget और फ़ैसला कौन करेगा, यह पूछें।\n5. बताएँ कि proposal कब मिलेगा।\n6. अगली कॉल अभी तय करें।'],
    },
    replies: [
      { title: ['Proposal sent', 'Proposal भेज दिया'], body: ['Hello {name}, I have sent the proposal. When can we talk for ten minutes to go through it?', 'नमस्ते {name}, मैंने proposal भेज दिया है। उस पर दस मिनट कब बात कर सकते हैं?'] },
      { title: ['Need from you', 'आपसे चाहिए'], body: ['Hello {name}, to start we need your logo file, brand colours, photos and page access. Please send what you have.', 'नमस्ते {name}, काम शुरू करने के लिए logo file, brand colours, photos और page access चाहिए। जो भी हो, भेज दें।'] },
      { title: ['Please approve', 'मंज़ूरी चाहिए'], body: ['Hello {name}, the first draft is ready. Please send all changes in one message so we can finish it quickly.', 'नमस्ते {name}, पहला draft तैयार है। कृपया सारे बदलाव एक ही संदेश में भेजें ताकि हम जल्दी पूरा कर सकें।'] },
    ],
    email: { name: 'project_start', subject: ['Starting your project', 'आपका project शुरू'], body: ['Hello {{1}},\n\nHappy to start working with you. Please send your logo, brand colours, photos and page access.\n\nYou will get the first draft after that, and one person from our team stays your contact.', 'नमस्ते {{1}},\n\nआपके साथ काम शुरू करके ख़ुशी है। कृपया logo, brand colours, photos और page access भेजें।\n\nउसके बाद पहला draft मिलेगा, और हमारी टीम से एक ही व्यक्ति आपसे बात करेगा।'] },
    process: { name: 'New client', steps: [{ name: 'Contract signed and advance taken', days: 2 }, { name: 'Collect logo, photos and access', days: 3 }, { name: 'First draft', days: 7 }, { name: 'Changes and approval', days: 10 }, { name: 'Deliver and take the balance', days: 14 }, { name: 'Ask for a review and a referral', days: 21 }] },
    pages: ['/app/booking', '/app/contracts', '/app/projects', '/app/timesheet', '/app/gallery', '/app/partners', '/app/access'],
  },
  {
    key: 'real_estate', label: 'Real Estate', example: 'Property dealer, builder, rentals', pipeline: 'Buyers',
    stages: [{ name: 'New enquiry', win: 5 }, { name: 'Need understood', win: 15, followUp: 2 }, { name: 'Site visit planned', win: 30, followUp: 1 }, { name: 'Site visit done', win: 45, followUp: 1, sla: 7 }, { name: 'Negotiation', win: 65, followUp: 2, sla: 10 }, { name: 'Token taken', win: 90, followUp: 3 }, { name: 'Deal closed' }, LOST],
    fields: [{ label: 'Buy or rent', type: 'dropdown', options: ['Buy', 'Rent', 'Sell', 'Lease'] }, { label: 'Property type', type: 'dropdown', options: ['1 BHK', '2 BHK', '3 BHK', '4 BHK or more', 'Plot', 'Shop', 'Office', 'Villa'] }, { label: 'Area wanted', type: 'text' }, { label: 'Budget', type: 'currency', dealValue: true }, { label: 'Home loan needed', type: 'checkbox' }, { label: 'Wants to move by', type: 'date' }],
    sources: ['99acres', 'MagicBricks', 'Housing.com', 'Hoarding', 'Channel partner'], lostReasons: ['Budget does not match', 'Location does not suit', 'Loan not approved', 'Bought elsewhere', ...NOT_REACHABLE], labels: ['Investor', 'NRI'],
    script: {
      title: ['First call to a buyer', 'ख़रीदार को पहली कॉल'],
      body: ['1. Ask: buy or rent, and for own use or investment?\n2. Ask area, size and budget.\n3. Ask by when they want to move, and if they need a loan.\n4. Suggest only two or three properties that fit.\n5. Fix a site visit with day and time.\n6. Send photos and the location on WhatsApp.', '1. पूछें: ख़रीदना है या किराए पर, रहने के लिए या investment?\n2. इलाका, size और budget पूछें।\n3. कब तक चाहिए और loan चाहिए या नहीं, यह पूछें।\n4. सिर्फ़ दो-तीन ठीक बैठने वाली property बताएँ।\n5. Site visit का दिन और समय तय करें।\n6. Photos और location WhatsApp पर भेजें।'],
    },
    replies: [
      { title: ['Site visit fixed', 'Site visit तय'], body: ['Hello {name}, your site visit is fixed. I will meet you there. Reply here if you need another time.', 'नमस्ते {name}, आपकी site visit तय है। मैं वहीं मिलूँगा/मिलूँगी। दूसरा समय चाहिए तो यहीं लिखें।'] },
      { title: ['After the visit', 'Visit के बाद'], body: ['Hello {name}, how did you like the property? Tell me what did not suit, and I will look for a better match.', 'नमस्ते {name}, property कैसी लगी? जो ठीक न लगा हो बताएँ, मैं उससे बेहतर ढूँढता/ढूँढती हूँ।'] },
      { title: ['Papers needed', 'कागज़ चाहिए'], body: ['Hello {name}, to go ahead please keep your PAN, Aadhaar and last six months of bank statements ready for the loan.', 'नमस्ते {name}, आगे बढ़ने के लिए loan हेतु PAN, Aadhaar और पिछले छह महीने का bank statement तैयार रखें।'] },
    ],
    email: { name: 'property_details', subject: ['Properties for you', 'आपके लिए property'], body: ['Hello {{1}},\n\nThank you for talking to us. We are picking the properties that match your need and will send photos, price and location.\n\nReply with a day that suits you for a site visit.', 'नमस्ते {{1}},\n\nहमसे बात करने के लिए धन्यवाद। हम आपकी ज़रूरत के हिसाब से property चुन रहे हैं और photos, दाम और location भेजेंगे।\n\nSite visit के लिए जो दिन ठीक हो, जवाब में लिखें।'] },
    process: { name: 'Sale closing', steps: [{ name: 'Token receipt', days: 1 }, { name: 'Check the title and papers', days: 7 }, { name: 'Agreement', days: 15 }, { name: 'Loan papers', days: 30 }, { name: 'Registration', days: 45 }, { name: 'Handover', days: 60 }] },
    pages: ['/app/gallery', '/app/booking', '/app/contracts', '/app/campaigns', '/app/field', '/app/partners', '/app/ivr', '/app/incentives', '/app/my-incentives'],
  },
  {
    key: 'consulting', label: 'Consultant', example: 'Vastu, astrology, business, finance, HR advice', pipeline: 'Consultations',
    stages: [{ name: 'New enquiry', win: 15 }, { name: 'Need understood', win: 30, followUp: 2 }, { name: 'Consultation booked', win: 60, followUp: 1 }, { name: 'Consultation done', win: 75, followUp: 2, sla: 7 }, { name: 'Package offered', win: 85, followUp: 2, sla: 7 }, WON, LOST],
    fields: [{ label: 'Topic', type: 'text' }, { label: 'What they want solved', type: 'textarea' }, { label: 'How to meet', type: 'dropdown', options: ['Phone', 'Video call', 'At our office', 'At their place'] }, { label: 'Preferred date', type: 'date' }, { label: 'Fee', type: 'currency', dealValue: true }],
    sources: ['YouTube', 'Seminar', 'Old client'], lostReasons: ['Fee too high', 'Took advice elsewhere', 'Not needed now', ...NOT_REACHABLE], labels: ['Repeat client'],
    script: {
      title: ['Understanding the need', 'ज़रूरत समझना'],
      body: ['1. Ask what is troubling them, and let them speak.\n2. Repeat it in your own words.\n3. Tell how you work and how long it takes. Do not promise a result.\n4. Tell the fee clearly.\n5. Fix the date and take the booking amount.', '1. पूछें कि परेशानी क्या है, और उन्हें बोलने दें।\n2. वही बात अपने शब्दों में दोहराएँ।\n3. बताएँ कि आप कैसे काम करते हैं और कितना समय लगता है। नतीजे का वादा न करें।\n4. Fee साफ़ बताएँ।\n5. तारीख़ तय करें और booking amount लें।'],
    },
    replies: [
      { title: ['Consultation confirmed', 'Consultation पक्की'], body: ['Hello {name}, your consultation is confirmed. Please keep your questions and papers ready.', 'नमस्ते {name}, आपकी consultation पक्की है। कृपया अपने सवाल और कागज़ तैयार रखें।'] },
      { title: ['After the consultation', 'Consultation के बाद'], body: ['Hello {name}, thank you for your time. I will send the notes soon. Write here if you have a question.', 'नमस्ते {name}, समय देने के लिए धन्यवाद। मैं notes जल्दी भेजूँगा/भेजूँगी। कोई सवाल हो तो यहीं लिखें।'] },
      { title: ['Booking amount', 'Booking amount'], body: ['Hello {name}, to keep your time please pay the booking amount and send the screenshot here.', 'नमस्ते {name}, आपका समय पक्का रखने के लिए कृपया booking amount देकर screenshot यहीं भेजें।'] },
    ],
    email: { name: 'consultation_details', subject: ['Your consultation', 'आपकी consultation'], body: ['Hello {{1}},\n\nThank you for booking. Before we meet, please reply with your main question and any papers we should read.', 'नमस्ते {{1}},\n\nBooking के लिए धन्यवाद। मिलने से पहले कृपया अपना मुख्य सवाल और जो कागज़ हमें पढ़ने चाहिए, जवाब में भेज दें।'] },
    process: { name: 'Consultation', steps: [{ name: 'Take the fee', days: 1 }, { name: 'Study the papers', days: 3 }, { name: 'Consultation', days: 5 }, { name: 'Send the report', days: 8 }, { name: 'Call after one month', days: 30 }] },
    pages: ['/app/booking', '/app/contracts', '/app/access', '/app/events', '/app/gallery', '/app/projects'],
  },
  {
    key: 'insurance', label: 'Insurance / Finance', example: 'Insurance agent, loans, mutual funds, tax', pipeline: 'Policies and loans',
    stages: [{ name: 'New enquiry', win: 10 }, { name: 'Need understood', win: 25, followUp: 2 }, { name: 'Quote shared', win: 45, followUp: 2, sla: 7 }, { name: 'Papers collected', win: 70, followUp: 2, sla: 7 }, { name: 'Sent to company', win: 85, followUp: 3, sla: 10 }, { name: 'Issued' }, LOST],
    fields: [{ label: 'Product', type: 'dropdown', options: ['Life', 'Health', 'Car', 'Two wheeler', 'Home loan', 'Personal loan', 'Business loan', 'Mutual fund', 'Other'] }, { label: 'Date of birth', type: 'date' }, { label: 'Yearly income', type: 'currency' }, { label: 'Current policy ends on', type: 'date' }, { label: 'Premium or loan amount', type: 'currency', dealValue: true }],
    sources: ['Renewal list', 'Bank partner', 'Old client'], lostReasons: ['Premium or rate too high', 'Took it elsewhere', 'Not approved', 'Papers not given', ...NOT_REACHABLE], labels: ['Renewal', 'Family'],
    script: {
      title: ['Understanding the need', 'ज़रूरत समझना'],
      body: ['1. Ask what they want to protect or pay for.\n2. Ask about family, income and what they already have.\n3. Compare two or three choices. Tell what is not covered too.\n4. Do not promise returns or approval.\n5. Tell which papers are needed and fix a day.', '1. पूछें कि किस चीज़ की सुरक्षा या ज़रूरत है।\n2. परिवार, income और पहले से क्या है, यह पूछें।\n3. दो-तीन विकल्प मिलाकर दिखाएँ। क्या cover नहीं है, यह भी बताएँ।\n4. Return या approval का वादा न करें।\n5. कौन से कागज़ चाहिए बताएँ और दिन तय करें।'],
    },
    replies: [
      { title: ['Papers needed', 'कागज़ चाहिए'], body: ['Hello {name}, please keep your PAN, Aadhaar, a photo and bank details ready. Do not send an OTP or password to anyone, not even to us.', 'नमस्ते {name}, कृपया PAN, Aadhaar, photo और bank details तैयार रखें। OTP या password किसी को न भेजें, हमें भी नहीं।'] },
      { title: ['Renewal reminder', 'Renewal की याद'], body: ['Hello {name}, your policy ends soon. Shall I send the renewal amount and other choices?', 'नमस्ते {name}, आपकी policy जल्दी ख़त्म हो रही है। Renewal की रकम और दूसरे विकल्प भेज दूँ?'] },
      { title: ['Sent for approval', 'मंज़ूरी के लिए भेजा'], body: ['Hello {name}, your papers have been sent to the company. I will tell you as soon as they answer.', 'नमस्ते {name}, आपके कागज़ कंपनी को भेज दिए हैं। जवाब आते ही बता दूँगा/दूँगी।'] },
    ],
    email: { name: 'papers_needed', subject: ['Papers needed', 'ज़रूरी कागज़'], body: ['Hello {{1}},\n\nTo go ahead we need PAN, Aadhaar, one photo and bank details. We never ask for an OTP or a password.\n\nReply if you have any question.', 'नमस्ते {{1}},\n\nआगे बढ़ने के लिए PAN, Aadhaar, एक photo और bank details चाहिए। हम OTP या password कभी नहीं माँगते।\n\nकोई सवाल हो तो जवाब दें।'] },
    process: { name: 'After issue', steps: [{ name: 'Check the document for mistakes', days: 1 }, { name: 'Send it to the customer', days: 2 }, { name: 'Explain the main points on a call', days: 4 }, { name: 'Note the renewal date', days: 5 }, { name: 'Ask for a referral', days: 15 }] },
    pages: ['/app/access', '/app/booking', '/app/campaigns', '/app/ivr', '/app/field', '/app/partners', '/app/incentives', '/app/my-incentives'],
  },
  {
    key: 'software', label: 'Software / Website', example: 'SaaS, website and app development, IT services', pipeline: 'Sales',
    stages: [{ name: 'New enquiry', win: 10 }, { name: 'Need understood', win: 20, followUp: 2 }, { name: 'Demo given', win: 40, followUp: 2, sla: 7 }, { name: 'Trial running', win: 60, followUp: 3, sla: 14 }, { name: 'Quote sent', win: 75, followUp: 2, sla: 7 }, WON, LOST],
    fields: [{ label: 'Company name', type: 'text' }, { label: 'Team size', type: 'dropdown', options: ['1 to 5', '6 to 20', '21 to 100', 'More than 100'] }, { label: 'Uses now', type: 'text' }, { label: 'Must have features', type: 'textarea' }, { label: 'Wants to start by', type: 'date' }, { label: 'Deal value', type: 'currency', dealValue: true }],
    sources: ['LinkedIn', 'Free trial', 'Partner'], lostReasons: ['Price too high', 'Feature missing', 'Chose another product', 'Project put off', ...NOT_REACHABLE], labels: ['Trial', 'Yearly plan'],
    script: {
      title: ['Before the demo', 'Demo से पहले'],
      body: ['1. Ask what they use now and what goes wrong with it.\n2. Ask how many people will use it.\n3. Ask who decides and by when.\n4. Show only the three things they need.\n5. Agree on the next step before you end the call.', '1. पूछें कि अभी क्या इस्तेमाल करते हैं और उसमें क्या दिक्कत है।\n2. कितने लोग इस्तेमाल करेंगे, यह पूछें।\n3. फ़ैसला कौन और कब तक करेगा, यह पूछें।\n4. सिर्फ़ वही तीन चीज़ें दिखाएँ जो उन्हें चाहिए।\n5. कॉल ख़त्म करने से पहले अगला कदम तय करें।'],
    },
    replies: [
      { title: ['Demo confirmed', 'Demo पक्का'], body: ['Hello {name}, your demo is confirmed. Please join from a laptop, and bring the person who will use it every day.', 'नमस्ते {name}, आपका demo पक्का है। कृपया laptop से जुड़ें, और जो रोज़ इस्तेमाल करेगा उसे भी साथ लाएँ।'] },
      { title: ['Trial check', 'Trial कैसा चल रहा है'], body: ['Hello {name}, how is the trial going? Tell me where you are stuck and I will help you today.', 'नमस्ते {name}, trial कैसा चल रहा है? जहाँ अटके हों बताएँ, मैं आज ही मदद करूँगा/करूँगी।'] },
      { title: ['Quote sent', 'Quote भेज दिया'], body: ['Hello {name}, I have sent the quote. Shall we go through it together on a short call?', 'नमस्ते {name}, मैंने quote भेज दिया है। क्या एक छोटी कॉल पर साथ देख लें?'] },
    ],
    email: { name: 'demo_follow_up', subject: ['Thank you for the demo call', 'Demo के लिए धन्यवाद'], body: ['Hello {{1}},\n\nThank you for your time. Reply with your questions and we will answer them the same day.\n\nTell us when you want to start and how many people will use it.', 'नमस्ते {{1}},\n\nसमय देने के लिए धन्यवाद। अपने सवाल जवाब में लिखें, हम उसी दिन उत्तर देंगे।\n\nबताएँ कि कब शुरू करना है और कितने लोग इस्तेमाल करेंगे।'] },
    process: { name: 'New customer', steps: [{ name: 'Take the payment and make the bill', days: 1 }, { name: 'Create the account', days: 1 }, { name: 'Bring in their data', days: 5 }, { name: 'Train the team', days: 7 }, { name: 'Check after two weeks', days: 14 }] },
    pages: ['/app/booking', '/app/contracts', '/app/access', '/app/projects', '/app/timesheet', '/app/partners', '/app/videos', '/app/courses', '/app/developer', '/app/automation/api-templates'],
  },
];
export const packByKey = (key: string | null | undefined): BusinessPack | null => BUSINESS_PACKS.find((p) => p.key === key) ?? null;
export const inLanguage = (b: Both, lang: PackLanguage) => b[lang === 'hi' ? 1 : 0];

/** The parts of a ready setup that can be added one by one. */
export const PACK_PARTS = { stages: 'Stages', fields: 'Lead fields', lists: 'Lead sources, lost reasons and labels', messages: 'Call script, quick replies and an email', process: 'Steps after a sale', menu: 'Shorter menu' } as const;
export type PackPart = keyof typeof PACK_PARTS;
export const PACK_PART_KEYS = Object.keys(PACK_PARTS) as [PackPart, ...PackPart[]];

/** Last stages by meaning: the second last wins, the last loses. */
export const stageKinds = (p: BusinessPack) => p.stages.map((s, i) => ({ ...s, isWon: i === p.stages.length - 2, isLost: i === p.stages.length - 1 }));
const same = (a: string) => a.trim().toLowerCase();
/** The entries that are not there yet, whatever the capital letters. */
export const missingOf = (want: string[], have: string[]) => { const h = new Set(have.map(same)); return want.filter((w) => !h.has(same(w))); };
